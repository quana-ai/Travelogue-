import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Bill, Travel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../crypto/crypto.service';
import { CreateTravelDto } from './dto/create-travel.dto';

export const TRAVEL_STATUSES = ['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'] as const;

/** Turn a stored amount such as "1,234.50" into a number; anything unreadable counts as 0. */
export function parseAmount(value: string | null | undefined): number {
  if (!value) return 0;
  const n = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function parseJsonArray<T>(value: string | null | undefined): T[] {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

@Injectable()
export class TravelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoService: CryptoService,
  ) {}

  /** The travel running right now (start <= now <= end); the most recently started wins. */
  async findActiveTravel(userId: string, now = new Date()) {
    return this.prisma.travel.findFirst({
      where: { userId, deletedAt: null, startAt: { lte: now }, endAt: { gte: now } },
      orderBy: { startAt: 'desc' },
    });
  }

  async create(userId: string, dto: CreateTravelDto) {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    if (endAt <= startAt) {
      throw new BadRequestException('The end date and time must be after the start.');
    }
    const origin = dto.origin.trim();
    const destination = dto.destination.trim();
    const places = Array.from(new Set((dto.places || []).map((p) => p.trim()).filter(Boolean)));
    const now = new Date().toISOString();
    const travel = await this.prisma.travel.create({
      data: {
        userId,
        name: dto.name?.trim() || `${origin} to ${destination}`,
        origin,
        destination,
        places: JSON.stringify(places),
        type: dto.type || 'BUSINESS',
        startAt,
        endAt,
        statusHistory: JSON.stringify([{ status: 'PENDING', at: now }]),
      },
    });
    return this.present(travel, []);
  }

  async list(userId: string) {
    const travels = await this.prisma.travel.findMany({
      where: { userId, deletedAt: null },
      include: { bills: { where: { deletedAt: null } } },
      orderBy: { startAt: 'desc' },
    });
    return travels.map((t) => this.present(t, t.bills));
  }

  async getActive(userId: string) {
    const active = await this.findActiveTravel(userId);
    if (!active) return { travel: null };
    const bills = await this.prisma.bill.findMany({ where: { travelId: active.id, deletedAt: null } });
    return { travel: this.present(active, bills) };
  }

  async get(userId: string, travelId: string) {
    const travel = await this.prisma.travel.findFirst({
      where: { id: travelId, userId, deletedAt: null },
      include: { bills: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } } },
    });
    if (!travel) throw new NotFoundException('Travel not found');
    return {
      ...this.present(travel, travel.bills),
      bills: travel.bills.map((b) => this.presentBill(b)),
    };
  }

  /** Delete a travel (soft delete: the record is kept). Its bills stay; they are no longer linked to it. */
  async remove(userId: string, travelId: string) {
    const travel = await this.prisma.travel.findFirst({ where: { id: travelId, userId, deletedAt: null } });
    if (!travel) throw new NotFoundException('Travel not found');
    await this.prisma.$transaction([
      this.prisma.bill.updateMany({ where: { travelId, userId }, data: { travelId: null } }),
      this.prisma.travel.update({ where: { id: travelId }, data: { deletedAt: new Date() } }),
    ]);
    return { success: true, message: 'Travel deleted' };
  }

  /** Finish a travel now, so new scans are no longer linked to it. */
  async end(userId: string, travelId: string) {
    const travel = await this.prisma.travel.findFirst({ where: { id: travelId, userId, deletedAt: null } });
    if (!travel) throw new NotFoundException('Travel not found');
    const now = new Date();
    if (travel.endAt <= now) return { success: true, message: 'Travel already ended' };
    await this.prisma.travel.update({
      where: { id: travelId },
      data: { endAt: now < travel.startAt ? travel.startAt : now },
    });
    return { success: true, message: 'Travel ended' };
  }

  /** Submit the business expenses of a travel to finance. Personal bills are never submitted. */
  async submit(userId: string, travelId: string) {
    const travel = await this.prisma.travel.findFirst({
      where: { id: travelId, userId, deletedAt: null },
      include: { bills: { where: { deletedAt: null } } },
    });
    if (!travel) throw new NotFoundException('Travel not found');
    if (travel.type === 'PERSONAL') {
      throw new BadRequestException('Personal travel is private and is never sent to Finance.');
    }
    if (!['PENDING', 'REJECTED'].includes(travel.status)) {
      throw new BadRequestException('This travel has already been submitted to finance.');
    }
    const businessBills = travel.bills.filter((b) => !b.isPersonal && b.status !== 'INVALID_DOCUMENT');
    if (businessBills.length === 0) {
      throw new BadRequestException('Add at least one business bill before submitting.');
    }
    const now = new Date();
    const history = parseJsonArray<{ status: string; at: string }>(travel.statusHistory);
    history.push({ status: 'SUBMITTED', at: now.toISOString() });
    const updated = await this.prisma.travel.update({
      where: { id: travelId },
      data: { status: 'SUBMITTED', submittedAt: now, statusHistory: JSON.stringify(history) },
      include: { bills: { where: { deletedAt: null } } },
    });
    return this.present(updated, updated.bills);
  }

  private presentBill(b: Bill) {
    const invalid = b.status === 'INVALID_DOCUMENT';
    return {
      id: b.id,
      merchant: invalid ? 'Not a bill' : this.cryptoService.decryptFieldSafe(b.encryptedMerchant) || 'Unknown Merchant',
      total: invalid ? '' : this.cryptoService.decryptFieldSafe(b.encryptedTotal) || '0.00',
      currency: b.currency,
      date: b.date,
      status: b.status,
      category: b.category,
      subcategory: b.subcategory,
      isPersonal: b.isPersonal,
      mimeType: b.mimeType,
      createdAt: b.createdAt,
    };
  }

  private present(t: Travel, bills: Bill[]) {
    let personal = 0;
    let business = 0;
    for (const b of bills) {
      if (b.deletedAt || b.status === 'INVALID_DOCUMENT') continue;
      const amount = parseAmount(this.cryptoService.decryptFieldSafe(b.encryptedTotal));
      // Everything in a personal travel is personal: it never counts towards Finance.
      if (b.isPersonal || t.type === 'PERSONAL') personal += amount;
      else business += amount;
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const now = new Date();
    return {
      id: t.id,
      name: t.name,
      origin: t.origin,
      destination: t.destination,
      places: parseJsonArray<string>(t.places),
      type: t.type,
      startAt: t.startAt,
      endAt: t.endAt,
      isActive: t.startAt <= now && t.endAt >= now,
      status: t.status,
      statusHistory: parseJsonArray<{ status: string; at: string }>(t.statusHistory),
      submittedAt: t.submittedAt,
      billCount: bills.filter((b) => !b.deletedAt).length,
      personalTotal: round(personal),
      businessTotal: round(business),
      total: round(personal + business),
      createdAt: t.createdAt,
    };
  }
}
