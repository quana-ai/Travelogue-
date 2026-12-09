import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CryptoService } from '../crypto/crypto.service';
import * as crypto from 'crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';

export interface StoredFileInfo {
  filePath: string;
  fileHash: string;
}

/**
 * Stores AES-256-GCM encrypted bill files in a private AWS S3 bucket (the only bill storage).
 *
 * Required settings: AWS_REGION, AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY.
 * Objects live at "<userId>/<uuid>.enc"; the database stores "s3://<bucket>/<userId>/<uuid>.enc".
 * Files from the earlier Supabase storage are moved with scripts/migrate-bills-to-s3.js.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly bucket: string;
  private readonly s3: S3Client;

  constructor(
    private readonly cryptoService: CryptoService,
    private readonly configService: ConfigService,
  ) {
    const bucket = this.configService.get<string>('AWS_S3_BUCKET');
    const region = this.configService.get<string>('AWS_REGION');
    if (!bucket || !region) {
      throw new Error('AWS_S3_BUCKET and AWS_REGION must be set: bill files are stored in AWS S3.');
    }
    this.bucket = bucket;
    // Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY via the SDK's default chain.
    this.s3 = new S3Client({ region });
    this.logger.log(`Bill files are stored in S3 bucket "${this.bucket}".`);
  }

  /** Encrypts the file and stores it in S3. Returns the S3 URI and SHA-256 of the plaintext. */
  async saveEncryptedFile(file: Express.Multer.File, ownerId: string): Promise<StoredFileInfo> {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file content provided');
    }
    if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new BadRequestException('Invalid owner');

    const fileHash = this.cryptoService.calculateSha256(file.buffer);
    const { iv, ciphertext, tag } = this.cryptoService.encryptBuffer(file.buffer);
    // Format: IV (12 bytes) + Tag (16 bytes) + Ciphertext
    const combined = Buffer.concat([iv, tag, ciphertext]);
    const key = `${ownerId}/${crypto.randomUUID()}.enc`;

    try {
      await this.s3.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: combined,
        ContentType: 'application/octet-stream',
        ChecksumSHA256: crypto.createHash('sha256').update(combined).digest('base64'),
        ServerSideEncryption: 'AES256',
        IfNoneMatch: '*',
      }));
      // Validate the upload landed intact before recording it.
      const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      if (head.ContentLength !== combined.length) throw new Error('size mismatch after upload');
    } catch (err) {
      this.logger.error(`S3 upload failed: ${(err as Error).name}: ${(err as Error).message}`);
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })).catch(() => undefined);
      throw new ServiceUnavailableException('Could not store the bill file. Please try again.');
    }
    return { filePath: `s3://${this.bucket}/${key}`, fileHash };
  }

  /** Reads, decrypts (in memory) and verifies the integrity of a stored bill file. */
  async readDecryptedFile(filePath: string, expectedHash?: string): Promise<Buffer> {
    const combined = await this.readS3(filePath);
    if (combined.length < 28) {
      throw new BadRequestException('Corrupted file structure');
    }
    const decrypted = this.cryptoService.decryptBuffer(
      combined.subarray(28),
      combined.subarray(0, 12),
      combined.subarray(12, 28),
    );
    if (expectedHash && this.cryptoService.calculateSha256(decrypted) !== expectedHash) {
      throw new BadRequestException('File integrity check failed: SHA-256 mismatch');
    }
    return decrypted;
  }

  async removeFile(filePath: string): Promise<void> {
    let location: { bucket: string; key: string };
    try {
      location = this.parseS3Url(filePath);
    } catch {
      this.logger.warn('Skipped deleting a bill file that is not in S3.');
      return;
    }
    try {
      await this.s3.send(new DeleteObjectCommand({ Bucket: location.bucket, Key: location.key }));
    } catch (err) {
      this.logger.warn(`S3 delete failed for ${location.key}: ${(err as Error).name}`);
    }
  }

  private parseS3Url(url: string): { bucket: string; key: string } {
    const m = /^s3:\/\/([a-z0-9.-]{3,63})\/([0-9a-f-]{36}\/[0-9a-f-]{36}\.enc)$/i.exec(url);
    if (!m) throw new NotFoundException('Bill file not found');
    return { bucket: m[1], key: m[2] };
  }

  private async readS3(url: string): Promise<Buffer> {
    const { bucket, key } = this.parseS3Url(url);
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    } catch (err) {
      const name = (err as Error).name;
      if (name === 'NoSuchKey' || name === 'NotFound') throw new NotFoundException('Bill file not found');
      this.logger.error(`S3 download failed: ${name}: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Could not load the bill file. Please try again.');
    }
  }
}
