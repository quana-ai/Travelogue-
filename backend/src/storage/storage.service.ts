import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CryptoService } from '../crypto/crypto.service';
import * as fs from 'fs';
import * as path from 'path';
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
 * Stores AES-256-GCM encrypted bill files.
 *
 * When AWS_S3_BUCKET (with AWS_REGION and AWS credentials) is set, new files go to the
 * private S3 bucket under "<userId>/<uuid>.enc" and the database stores
 * "s3://<bucket>/<userId>/<uuid>.enc". Files saved earlier stay readable from where they are.
 *
 * When SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set, files go to the private
 * Supabase Storage bucket (SUPABASE_BILLS_BUCKET) under "<userId>/<uuid>.enc".
 * Otherwise they are written to the local ./uploads directory (development fallback).
 * Legacy local files (keys without a "/") are still readable from ./uploads.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly uploadDir = path.resolve(process.cwd(), 'uploads');
  private readonly supabaseUrl?: string;
  private readonly supabaseKey?: string;
  private readonly bucket: string;
  private readonly s3Bucket?: string;
  private readonly s3?: S3Client;

  constructor(
    private readonly cryptoService: CryptoService,
    private readonly configService: ConfigService,
  ) {
    this.supabaseUrl = this.configService.get<string>('SUPABASE_URL')?.replace(/\/+(rest\/v1\/?)?$/, '');
    this.supabaseKey = this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    this.bucket = this.configService.get<string>('SUPABASE_BILLS_BUCKET') || 'bills';

    this.s3Bucket = this.configService.get<string>('AWS_S3_BUCKET') || undefined;
    if (this.s3Bucket) {
      const region = this.configService.get<string>('AWS_REGION');
      if (!region) throw new Error('AWS_REGION must be set when AWS_S3_BUCKET is set.');
      // Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY via the SDK's default chain.
      this.s3 = new S3Client({ region });
    }

    if (!this.s3 && !this.useSupabase && process.env.NODE_ENV === 'production') {
      throw new Error('Configure AWS_S3_BUCKET (or Supabase Storage) in production.');
    }
    this.logger.log(this.s3
      ? `Bill files are stored in S3 bucket "${this.s3Bucket}".`
      : this.useSupabase
      ? `Bill files are stored in Supabase Storage bucket "${this.bucket}".`
      : `Supabase Storage not configured; bill files are stored locally in ${this.uploadDir}.`);
  }

  private get useSupabase(): boolean {
    return Boolean(this.supabaseUrl && this.supabaseKey);
  }

  /** Encrypts the file and stores it. Returns the opaque storage key and SHA-256 of the plaintext. */
  async saveEncryptedFile(file: Express.Multer.File, ownerId: string): Promise<StoredFileInfo> {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file content provided');
    }

    const fileHash = this.cryptoService.calculateSha256(file.buffer);
    const { iv, ciphertext, tag } = this.cryptoService.encryptBuffer(file.buffer);
    // Format: IV (12 bytes) + Tag (16 bytes) + Ciphertext
    const combined = Buffer.concat([iv, tag, ciphertext]);
    const opaqueName = `${crypto.randomUUID()}.enc`;

    if (this.s3) {
      if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new BadRequestException('Invalid owner');
      const key = `${ownerId}/${opaqueName}`;
      const checksum = crypto.createHash('sha256').update(combined).digest('base64');
      try {
        await this.s3.send(new PutObjectCommand({
          Bucket: this.s3Bucket,
          Key: key,
          Body: combined,
          ContentType: 'application/octet-stream',
          ChecksumSHA256: checksum,
          ServerSideEncryption: 'AES256',
          IfNoneMatch: '*',
        }));
        // Validate the upload landed intact before recording it.
        const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.s3Bucket, Key: key }));
        if (head.ContentLength !== combined.length) throw new Error('size mismatch after upload');
      } catch (err) {
        this.logger.error(`S3 upload failed: ${(err as Error).name}: ${(err as Error).message}`);
        await this.s3.send(new DeleteObjectCommand({ Bucket: this.s3Bucket, Key: key })).catch(() => undefined);
        throw new ServiceUnavailableException('Could not store the bill file. Please try again.');
      }
      return { filePath: `s3://${this.s3Bucket}/${key}`, fileHash };
    }

    if (this.useSupabase) {
      if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new BadRequestException('Invalid owner');
      const key = `${ownerId}/${opaqueName}`;
      const res = await this.storageRequest('POST', key, combined);
      if (!res.ok) {
        this.logger.error(`Supabase upload failed (${res.status}): ${await res.text()}`);
        throw new ServiceUnavailableException('Could not store the bill file. Please try again.');
      }
      return { filePath: key, fileHash };
    }

    await fs.promises.mkdir(this.uploadDir, { recursive: true });
    await fs.promises.writeFile(path.join(this.uploadDir, opaqueName), combined, { flag: 'wx' });
    return { filePath: opaqueName, fileHash };
  }

  /** Reads, decrypts (in memory) and verifies the integrity of a stored bill file. */
  async readDecryptedFile(filePath: string, expectedHash?: string): Promise<Buffer> {
    const combined = this.isS3Url(filePath)
      ? await this.readS3(filePath)
      : this.isRemoteKey(filePath)
      ? await this.readRemote(filePath)
      : await this.readLocal(filePath);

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
    if (this.isS3Url(filePath)) {
      const { bucket, key } = this.parseS3Url(filePath);
      try {
        await this.s3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      } catch (err) {
        this.logger.warn(`S3 delete failed for ${key}: ${(err as Error).name}`);
      }
      return;
    }
    if (this.isRemoteKey(filePath)) {
      const res = await this.storageRequest('DELETE', filePath);
      if (!res.ok && res.status !== 404) {
        this.logger.warn(`Supabase delete failed for ${filePath} (${res.status})`);
      }
      return;
    }
    await fs.promises.rm(this.localPath(filePath), { force: true });
  }

  private isS3Url(filePath: string): boolean {
    return filePath.startsWith('s3://');
  }

  private parseS3Url(url: string): { bucket: string; key: string } {
    const m = /^s3:\/\/([a-z0-9.-]{3,63})\/([0-9a-f-]{36}\/[0-9a-f-]{36}\.enc)$/i.exec(url);
    if (!m) throw new BadRequestException('Invalid bill file path');
    return { bucket: m[1], key: m[2] };
  }

  private s3Client(): S3Client {
    if (!this.s3) throw new ServiceUnavailableException('Bill storage is not configured.');
    return this.s3;
  }

  private async readS3(url: string): Promise<Buffer> {
    const { bucket, key } = this.parseS3Url(url);
    try {
      const res = await this.s3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    } catch (err) {
      const name = (err as Error).name;
      if (name === 'NoSuchKey' || name === 'NotFound') throw new NotFoundException('Bill file not found');
      if (err instanceof ServiceUnavailableException) throw err;
      this.logger.error(`S3 download failed: ${name}: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Could not load the bill file. Please try again.');
    }
  }

  private isRemoteKey(filePath: string): boolean {
    return filePath.includes('/');
  }

  private async readRemote(key: string): Promise<Buffer> {
    if (!this.useSupabase) throw new ServiceUnavailableException('Bill storage is not configured.');
    const res = await this.storageRequest('GET', key);
    if (res.status === 404 || res.status === 400) throw new NotFoundException('Bill file not found');
    if (!res.ok) {
      this.logger.error(`Supabase download failed (${res.status}): ${await res.text()}`);
      throw new ServiceUnavailableException('Could not load the bill file. Please try again.');
    }
    return Buffer.from(await res.arrayBuffer());
  }

  private async readLocal(filePath: string): Promise<Buffer> {
    const fullPath = this.localPath(filePath);
    if (!fs.existsSync(fullPath)) throw new NotFoundException('Bill file not found on disk');
    return fs.promises.readFile(fullPath);
  }

  private localPath(filePath: string): string {
    const fullPath = path.join(this.uploadDir, filePath);
    if (path.dirname(fullPath) !== this.uploadDir) {
      throw new BadRequestException('Invalid bill file path');
    }
    return fullPath;
  }

  private storageRequest(method: 'GET' | 'POST' | 'DELETE', key: string, body?: Buffer) {
    if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.enc$/i.test(key)) {
      throw new BadRequestException('Invalid bill file path');
    }
    const url = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    return fetch(url, {
      method,
      headers: {
        apikey: this.supabaseKey!,
        Authorization: `Bearer ${this.supabaseKey}`,
        ...(body ? { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' } : {}),
      },
      body: body ? new Uint8Array(body) : undefined,
    });
  }
}
