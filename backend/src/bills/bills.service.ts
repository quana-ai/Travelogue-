import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
  ServiceUnavailableException,
  HttpException,
  HttpStatus,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { CryptoService } from '../crypto/crypto.service';
import { OcrService, OcrResult } from '../ocr/ocr.service';
import { UploadBillDto } from './dto/upload-bill.dto';
import { ConfirmBillDto } from './dto/confirm-bill.dto';
import { TravelsService } from '../travels/travels.service';

@Injectable()
export class BillsService implements OnModuleInit {
  private readonly logger = new Logger(BillsService.name);
  /** Upload timestamps per user for the in-memory rate limit (OCR is CPU-heavy). */
  private readonly uploadTimes = new Map<string, number[]>();
  private readonly uploadLimitPerMinute = Math.max(1, Number(process.env.UPLOAD_LIMIT_PER_MIN) || 10);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly cryptoService: CryptoService,
    private readonly ocrService: OcrService,
    private readonly travelsService: TravelsService,
  ) {}

  /**
   * Validate bill content before storing the uploaded file or creating a record.
   */
  async uploadBill(userId: string, file: Express.Multer.File, dto: UploadBillDto) {
    this.checkUploadRate(userId);
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'INVALID_FILE_TYPE',
        code: 'INVALID_FILE_TYPE',
        message: 'Please provide a bill image or PDF (max 10MB).',
      });
    }

    if (dto.viewId) {
      const view = await this.prisma.view.findFirst({ where: { id: dto.viewId, userId, deletedAt: null } });
      if (!view) {
        throw new BadRequestException('The selected view does not exist.');
      }
    }

    let travelId: string | null = null;
    let travelIsPersonal = false;
    if (dto.travelId) {
      const travel = await this.prisma.travel.findFirst({ where: { id: dto.travelId, userId, deletedAt: null } });
      if (!travel) {
        throw new BadRequestException('The selected travel does not exist.');
      }
      travelId = travel.id;
      travelIsPersonal = travel.type === 'PERSONAL';
    } else {
      const active = await this.travelsService.findActiveTravel(userId);
      travelId = active?.id ?? null;
      travelIsPersonal = active?.type === 'PERSONAL';
    }

    let ocrResult: OcrResult;
    try {
      ocrResult = await this.ocrService.processBillImage(file.buffer, file.mimetype);
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof UnprocessableEntityException) throw error;
      console.error('Bill validation OCR failed:', error);
      throw new ServiceUnavailableException('Bill validation is temporarily unavailable. Please try again shortly.');
    }

    if (!ocrResult.isReceipt) {
      const statusCode = ocrResult.statusCode || (
        ocrResult.errorCode === 'INVALID_FILE_TYPE' || ocrResult.errorCode === 'IMAGE_QUALITY_LOW' ? 400 : 422
      );
      const errorCode = ocrResult.errorCode || 'NOT_A_BILL';
      const errorMessage = ocrResult.error || 'No valid bill detected. Please upload a valid bill or receipt.';

      const payload = {
        statusCode,
        error: errorCode,
        code: errorCode,
        message: errorMessage,
      };

      if (statusCode === 400) {
        throw new BadRequestException(payload);
      } else {
        throw new UnprocessableEntityException(payload);
      }
    }

    const stored = await this.storageService.saveEncryptedFile(file, userId);

    try {
      // Bills from a personal travel default to personal unless the upload says otherwise.
      const isPersonal = dto.isPersonal !== undefined ? dto.isPersonal === 'true' : travelIsPersonal;
      const bill = await this.prisma.bill.create({
        data: {
          userId,
          viewId: dto.viewId || null,
          travelId,
          category: dto.category || ocrResult.suggestedCategory || 'Meals',
          subcategory: dto.subcategory || ocrResult.suggestedSubcategory || 'Team Meals',
          isPersonal,
          status: 'READY_FOR_REVIEW',
          filePath: stored.filePath,
          fileHash: stored.fileHash,
          mimeType: file.mimetype,
          // Amounts default to INR; the user can change the currency during review.
          currency: 'INR',
          extractionMeta: this.cryptoService.encryptField(JSON.stringify(ocrResult)),
        },
      });

      return {
        billId: bill.id,
        travelId,
        status: bill.status,
        message: 'Bill uploaded successfully. Review the extracted details.',
      };
    } catch (error) {
      await this.storageService.removeFile(stored.filePath);
      throw error;
    }
  }

  /**
   * Polled by client to get OCR extraction status & detected fields.
   */
  async getExtraction(userId: string, billId: string) {
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, userId },
      include: { view: true },
    });

    if (!bill) {
      throw new NotFoundException('Bill not found');
    }

    const extraction = this.readExtractionMeta(bill.extractionMeta);

    return {
      id: bill.id,
      status: bill.status,
      extraction,
      currentView: bill.view ? { id: bill.view.id, name: bill.view.name } : null,
      category: bill.category,
      subcategory: bill.subcategory,
      isPersonal: bill.isPersonal,
    };
  }

  /**
   * User reviews and confirms extracted bill fields.
   */
  async confirmBill(userId: string, billId: string, dto: ConfirmBillDto) {
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, userId },
    });

    if (!bill) {
      throw new NotFoundException('Bill not found');
    }

    if (bill.status === 'INVALID_DOCUMENT') {
      throw new BadRequestException('This upload was not recognized as a bill or receipt and cannot be saved as an expense. Upload a clear bill, invoice, or receipt instead.');
    }

    if (dto.viewId) {
      const view = await this.prisma.view.findFirst({ where: { id: dto.viewId, userId, deletedAt: null } });
      if (!view) {
        throw new BadRequestException('The selected view does not exist.');
      }
    }

    // Encrypt sensitive values using AES-256-GCM
    const encryptedMerchant = this.cryptoService.encryptField(dto.merchant);
    const encryptedBillNo = this.cryptoService.encryptField(dto.billNo || '');
    const encryptedTotal = this.cryptoService.encryptField(dto.total);
    const encryptedTax = this.cryptoService.encryptField(dto.tax || '');
    const encryptedPayment = this.cryptoService.encryptField(dto.payment || '');
    const encryptedItems = this.cryptoService.encryptField(dto.items || '');

    // Determine status: VERIFIED or NEEDS_REVIEW
    const isComplete = dto.merchant && dto.total && dto.date;
    const status = isComplete ? 'VERIFIED' : 'NEEDS_REVIEW';

    const updated = await this.prisma.bill.update({
      where: { id: billId },
      data: {
        encryptedMerchant,
        encryptedBillNo,
        encryptedTotal,
        encryptedTax,
        encryptedPayment,
        encryptedItems,
        // Keep the date empty when the bill shows none; the bill then stays NEEDS_REVIEW.
        date: dto.date || null,
        currency: dto.currency || 'INR',
        viewId: dto.viewId || bill.viewId,
        category: dto.category || bill.category,
        subcategory: dto.subcategory || bill.subcategory,
        isPersonal: dto.isPersonal !== undefined ? dto.isPersonal : bill.isPersonal,
        status,
      },
      include: { view: true },
    });

    return {
      success: true,
      status: updated.status,
      billId: updated.id,
    };
  }

  /**
   * List bills with search and multi-criteria filtering.
   */
  async listBills(userId: string, query: { q?: string; viewId?: string; category?: string; dateFilter?: string; fromDate?: string; toDate?: string; deleted?: boolean }) {
    const where: any = { userId, deletedAt: query.deleted ? { not: null } : null };

    if (query.viewId) {
      where.viewId = query.viewId;
    }
    if (query.category) {
      where.category = query.category;
    }

    // Date filtering
    if (query.dateFilter === '30') {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      where.date = { gte: thirtyDaysAgo };
    } else if (query.dateFilter === 'prev') {
      const now = new Date();
      const firstDayPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 10);
      const lastDayPrev = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().slice(0, 10);
      where.date = { gte: firstDayPrev, lte: lastDayPrev };
    } else if (query.fromDate || query.toDate) {
      where.date = {};
      if (query.fromDate) where.date.gte = query.fromDate;
      if (query.toDate) where.date.lte = query.toDate;
    }

    const bills = await this.prisma.bill.findMany({
      where,
      include: { view: true, shares: true, travel: true },
      orderBy: { createdAt: 'desc' },
    });

    // Decrypt sensitive fields for response
    const results = bills.map((b) => {
      const merchant = this.cryptoService.decryptFieldSafe(b.encryptedMerchant);
      const billNo = this.cryptoService.decryptFieldSafe(b.encryptedBillNo);
      const total = this.cryptoService.decryptFieldSafe(b.encryptedTotal);
      const tax = this.cryptoService.decryptFieldSafe(b.encryptedTax);
      const payment = this.cryptoService.decryptFieldSafe(b.encryptedPayment);
      const items = this.cryptoService.decryptFieldSafe(b.encryptedItems);

      return {
        id: b.id,
        merchant: b.status === 'INVALID_DOCUMENT' ? 'Not a bill' : merchant === null && b.encryptedMerchant ? 'Unreadable bill' : merchant || 'Unknown Merchant',
        billNo,
        total: b.status === 'INVALID_DOCUMENT' ? '' : total || '0.00',
        tax,
        currency: b.currency,
        payment,
        items,
        date: b.date,
        status: b.status,
        category: b.category,
        subcategory: b.subcategory,
        isPersonal: b.isPersonal,
        mimeType: b.mimeType,
        view: b.view ? { id: b.view.id, name: b.view.name } : null,
        travel: b.travel ? { id: b.travel.id, name: b.travel.name } : null,
        sharesCount: b.shares.length,
        createdAt: b.createdAt,
        deletedAt: b.deletedAt,
      };
    });

    // In-memory search by merchant or bill number (since they are stored encrypted)
    if (query.q) {
      const term = query.q.toLowerCase();
      return results.filter((b) => 
        b.merchant.toLowerCase().includes(term) || (b.billNo && b.billNo.toLowerCase().includes(term))
      );
    }

    return results;
  }

  /**
   * Retrieve and decrypt the bill file buffer.
   */
  async getBillFile(userId: string, billId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { contact: true } });
    if (!user) throw new NotFoundException('User not found');
    const activeShare = {
      OR: [
        { recipientId: userId },
        { recipientContact: user.contact },
      ],
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      ],
    };
    const bill = await this.prisma.bill.findFirst({
      where: {
        id: billId,
        OR: [
          { userId },
          { deletedAt: null, shares: { some: activeShare } },
          { deletedAt: null, view: { is: { shares: { some: activeShare } } } },
        ],
      },
    });

    if (!bill) {
      throw new NotFoundException('Bill not found or access denied');
    }

    return {
      buffer: await this.storageService.readDecryptedFile(bill.filePath, bill.fileHash),
      mimeType: bill.mimeType || 'application/octet-stream',
    };
  }

  /**
   * Move bill to a different view.
   */
  async moveBill(userId: string, billId: string, targetViewId: string) {
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, userId },
    });
    if (!bill) throw new NotFoundException('Bill not found');

    const view = await this.prisma.view.findFirst({
      where: { id: targetViewId, userId, deletedAt: null },
    });
    if (!view) throw new NotFoundException('Target view not found');

    await this.prisma.bill.update({
      where: { id: billId },
      data: { viewId: targetViewId },
    });

    return { success: true, message: `Moved to ${view.name}` };
  }

  /**
   * Move a bill to "Deleted bills". It stays restorable until deleted permanently.
   */
  async deleteBill(userId: string, billId: string) {
    const bill = await this.prisma.bill.findFirst({ where: { id: billId, userId, deletedAt: null } });
    if (!bill) throw new NotFoundException('Bill not found');
    await this.prisma.bill.update({ where: { id: billId }, data: { deletedAt: new Date() } });
    return { success: true, message: 'Bill moved to Deleted bills' };
  }

  async restoreBill(userId: string, billId: string) {
    const bill = await this.prisma.bill.findFirst({ where: { id: billId, userId, deletedAt: { not: null } } });
    if (!bill) throw new NotFoundException('Deleted bill not found');
    await this.prisma.bill.update({ where: { id: billId }, data: { deletedAt: null } });
    return { success: true, message: 'Bill restored' };
  }

  /**
   * Bills and their documents are never permanently deleted (soft delete only).
   * Kept for older app versions that still call ?permanent=true: the bill stays in "Deleted bills".
   */
  async deleteBillPermanently(userId: string, billId: string) {
    const bill = await this.prisma.bill.findFirst({ where: { id: billId, userId } });
    if (!bill) throw new NotFoundException('Bill not found');
    if (!bill.deletedAt) await this.prisma.bill.update({ where: { id: billId }, data: { deletedAt: new Date() } });
    return { success: true, message: 'Bill moved to Deleted bills' };
  }

  /** OCR results hold merchant, totals and items, so they are stored encrypted like the bill fields. */
  private readExtractionMeta(stored: string | null): any {
    if (!stored) return null;
    try {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === 'object' && 'ciphertext' in parsed && 'iv' in parsed && 'tag' in parsed) {
        return JSON.parse(this.cryptoService.decryptField(stored));
      }
      return parsed; // legacy plaintext row (encrypted by onModuleInit on the server's next start)
    } catch {
      // Unreadable (e.g. encrypted with another key): show the review without OCR suggestions.
      this.logger.warn('Stored OCR result could not be read; showing the bill without suggestions.');
      return null;
    }
  }

  /** One-off, idempotent: encrypt OCR results saved before they were encrypted. */
  async onModuleInit() {
    // Only the production server (which holds the real ENCRYPTION_KEY) may rewrite stored rows.
    // A laptop pointed at the same database must never re-encrypt them with its own key.
    if (process.env.NODE_ENV !== 'production') return;
    try {
      const legacy = await this.prisma.bill.findMany({
        where: { extractionMeta: { not: null }, NOT: { extractionMeta: { contains: '"ciphertext"' } } },
        select: { id: true, extractionMeta: true },
      });
      for (const row of legacy) {
        await this.prisma.bill.update({
          where: { id: row.id },
          data: { extractionMeta: this.cryptoService.encryptField(row.extractionMeta!) },
        });
      }
      if (legacy.length) this.logger.log(`Encrypted stored OCR results for ${legacy.length} bill(s).`);
    } catch (error) {
      this.logger.error(`Could not encrypt stored OCR results: ${error instanceof Error ? error.message : error}`);
    }
  }

  private checkUploadRate(userId: string) {
    const now = Date.now();
    const recent = (this.uploadTimes.get(userId) || []).filter((t) => now - t < 60_000);
    if (recent.length >= this.uploadLimitPerMinute) {
      throw new HttpException({
        statusCode: 429,
        error: 'TOO_MANY_UPLOADS',
        code: 'TOO_MANY_UPLOADS',
        message: 'Too many uploads in a short time. Please wait a minute and try again.',
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.uploadTimes.set(userId, recent);
  }
}
