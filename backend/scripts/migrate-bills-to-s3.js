/* One-off: move bill files from Supabase Storage to AWS S3.
 *
 * Copies each encrypted object byte-for-byte (no decryption), verifies size and SHA-256
 * in S3, then points Bill.filePath at "s3://<bucket>/<key>". Supabase objects are left in
 * place as a backup. Safe to re-run: bills already on S3 are skipped.
 *
 * Usage (from backend/):  node --env-file=.env scripts/migrate-bills-to-s3.js [--dry-run]
 * Needs: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BILLS_BUCKET,
 *        AWS_REGION, AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
 */
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

const dryRun = process.argv.includes('--dry-run');
const env = (k) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const supabaseUrl = env('SUPABASE_URL').replace(/\/+(rest\/v1\/?)?$/, '');
const supabaseKey = env('SUPABASE_SERVICE_ROLE_KEY');
const supabaseBucket = process.env.SUPABASE_BILLS_BUCKET || 'bills';
const bucket = env('AWS_S3_BUCKET');
const s3 = new S3Client({ region: env('AWS_REGION') });
const prisma = new PrismaClient();
const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.enc$/i;

(async () => {
  const bills = await prisma.bill.findMany({ select: { id: true, filePath: true } });
  const todo = bills.filter((b) => !b.filePath.startsWith('s3://'));
  console.log(`${bills.length} bills; ${todo.length} not on S3${dryRun ? ' (dry run)' : ''}.`);
  let moved = 0; const failed = [];

  for (const b of todo) {
    try {
      if (!KEY.test(b.filePath)) throw new Error('not a Supabase key (local file?)');
      const res = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(supabaseBucket)}/${b.filePath}`, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
      });
      if (!res.ok) throw new Error(`Supabase download ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      const sha = crypto.createHash('sha256').update(body).digest('base64');
      if (dryRun) { console.log(`would move ${b.id} (${body.length} bytes)`); continue; }

      try {
        await s3.send(new PutObjectCommand({
          Bucket: bucket, Key: b.filePath, Body: body, ContentType: 'application/octet-stream',
          ChecksumSHA256: sha, ServerSideEncryption: 'AES256', IfNoneMatch: '*',
        }));
      } catch (e) {
        if (e.name !== 'PreconditionFailed') throw e; // already copied by an earlier run
      }
      const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: b.filePath }));
      if (head.ContentLength !== body.length) throw new Error('size mismatch in S3');
      const back = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: b.filePath }));
      const backSha = crypto.createHash('sha256').update(Buffer.from(await back.Body.transformToByteArray())).digest('base64');
      if (backSha !== sha) throw new Error('checksum mismatch in S3');

      await prisma.bill.update({ where: { id: b.id }, data: { filePath: `s3://${bucket}/${b.filePath}` } });
      moved++;
      console.log(`moved ${b.id}`);
    } catch (e) {
      failed.push(b.id);
      console.log(`FAILED ${b.id}: ${e.message}`);
    }
  }
  console.log(`Done. Moved ${moved}, failed ${failed.length}.`);
  await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
})();
