import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage } from 'node:http';

const STREAM_HIGH_WATER_MARK = 1024 * 1024; // 1 MB bounded buffer
const DISK_RESERVE_BYTES = 50 * 1024 * 1024; // 50 MB safety reserve
const PROGRESS_THROTTLE_MS = 250;
const APPROVAL_TTL_MS = 2 * 60 * 1000;
const GRANT_TTL_MS = 10 * 60 * 1000;

export const MAX_FILE_SIZE_BYTES = Number(
  process.env.FASTDROP_MAX_FILE_SIZE_BYTES ?? 20 * 1024 * 1024 * 1024,
);

export const MAX_CONCURRENT_TRANSFERS = Math.max(
  1,
  Number(process.env.FASTDROP_MAX_CONCURRENT_TRANSFERS ?? 2),
);

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export type TransferStatus = 'uploading' | 'downloading' | 'completed' | 'cancelled' | 'failed';
export type TransferDirection = 'incoming' | 'outgoing';

export interface ServerTransferRecord {
  transferId: string;
  direction?: TransferDirection;
  fileName: string;
  savedFileName?: string;
  fileSizeBytes: number;
  bytesReceived: number;
  progress: number;
  deviceId: string;
  deviceName: string;
  status: TransferStatus;
  speedBytesPerSec: number;
  sha256?: string;
  startedAt: number;
  completedAt?: number;
  error?: string;
}

export interface IncomingFileItem {
  fileName: string;
  sanitizedName: string;
  fileSizeBytes: number;
}

export interface PublicIncomingApproval {
  approvalId: string;
  deviceId: string;
  deviceName: string;
  files: IncomingFileItem[];
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  createdAt: number;
  expiresAt: number;
}

export interface ApprovedUploadGrant {
  fileName: string;
  sanitizedName: string;
  fileSizeBytes: number;
  grantToken: string;
}

interface IncomingApprovalRecord extends PublicIncomingApproval {
  sessionId: string;
  grants?: ApprovedUploadGrant[];
}

interface UploadGrantRecord {
  grantId: string;
  grantHash: Buffer;
  sessionId: string;
  sanitizedName: string;
  fileSizeBytes: number;
  expiresAt: number;
}

export class Sha256MismatchError extends Error {
  constructor(message = 'SHA-256 integrity verification failed') {
    super(message);
    this.name = 'Sha256MismatchError';
  }
}

export function isValidSha256Hex(value: string): boolean {
  return SHA256_HEX_REGEX.test(value);
}

export function resolveDestinationDir(): string {
  const configured = process.env.FASTDROP_UPLOAD_DIR?.trim();
  const target = configured
    ? path.resolve(configured)
    : path.join(os.homedir(), 'Downloads', 'FastDrop');
  fs.mkdirSync(target, { recursive: true });
  return target;
}

/**
 * Strips path segments, control chars, and OS-unsafe characters to prevent directory traversal.
 */
export function sanitizeFilename(rawInput: string): string {
  let decoded = rawInput;
  try {
    decoded = decodeURIComponent(rawInput);
  } catch {
    // Keep raw string if malformed URI sequence
  }

  const normalized = decoded.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);

  let cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    cleaned = 'unnamed-file';
  }

  const parsed = path.parse(cleaned);
  if (WINDOWS_RESERVED_NAMES.has(parsed.name.toUpperCase())) {
    cleaned = `_${cleaned}`;
  }

  if (cleaned.length > 200) {
    const ext = parsed.ext.slice(0, 24);
    const stem = parsed.name.slice(0, 200 - ext.length);
    cleaned = `${stem}${ext}`;
  }

  return cleaned;
}

export function assertPathInsideDir(parentDir: string, candidatePath: string): void {
  const resolvedParent = path.resolve(parentDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const prefix = resolvedParent.endsWith(path.sep) ? resolvedParent : `${resolvedParent}${path.sep}`;
  if (!resolvedCandidate.startsWith(prefix)) {
    throw new Error('Path traversal rejected');
  }
}

export async function checkDiskSpace(
  destDir: string,
  requiredBytes: number,
): Promise<{ ok: true; availableBytes: number } | { ok: false; availableBytes: number }> {
  await fs.promises.mkdir(destDir, { recursive: true });
  const stats = await fs.promises.statfs(destDir);
  const availableBytes = Number(stats.bavail) * Number(stats.bsize);
  if (availableBytes < requiredBytes + DISK_RESERVE_BYTES) {
    return { ok: false, availableBytes };
  }
  return { ok: true, availableBytes };
}

async function closeWriteStream(stream: fs.WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve) => {
    stream.once('close', () => resolve());
    stream.destroy();
  });
}

async function resolveUniqueDestinationPath(
  destDir: string,
  safeFileName: string,
): Promise<{ finalPath: string; savedFileName: string }> {
  const parsed = path.parse(safeFileName);
  let attempt = 0;

  while (attempt < 10_000) {
    const candidateName =
      attempt === 0 ? safeFileName : `${parsed.name} (${attempt})${parsed.ext}`;
    const candidatePath = path.join(destDir, candidateName);
    assertPathInsideDir(destDir, candidatePath);

    try {
      await fs.promises.access(candidatePath, fs.constants.F_OK);
      attempt += 1;
    } catch {
      return { finalPath: candidatePath, savedFileName: candidateName };
    }
  }

  const fallbackName = `${parsed.name}-${crypto.randomUUID().slice(0, 8)}${parsed.ext}`;
  const fallbackPath = path.join(destDir, fallbackName);
  assertPathInsideDir(destDir, fallbackPath);
  return { finalPath: fallbackPath, savedFileName: fallbackName };
}

function hashToken(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

function toPublicApproval(record: IncomingApprovalRecord): PublicIncomingApproval {
  return {
    approvalId: record.approvalId,
    deviceId: record.deviceId,
    deviceName: record.deviceName,
    files: record.files,
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

export class TransferManager {
  private transfers = new Map<string, ServerTransferRecord>();
  private abortHandlers = new Map<string, () => void>();
  private activePerSession = new Map<string, number>();
  private incomingApprovals = new Map<string, IncomingApprovalRecord>();
  private uploadGrants = new Map<string, UploadGrantRecord>();
  private finalizeQueue: Promise<void> = Promise.resolve();
  readonly destinationDir: string;

  constructor(destinationDir = resolveDestinationDir()) {
    this.destinationDir = destinationDir;
    this.cleanupOrphanedPartFiles();
  }

  cleanupOrphanedPartFiles(): void {
    try {
      const entries = fs.readdirSync(this.destinationDir);
      for (const name of entries) {
        if (name.startsWith('.fastdrop-') && name.endsWith('.part')) {
          const target = path.join(this.destinationDir, name);
          assertPathInsideDir(this.destinationDir, target);
          fs.unlinkSync(target);
        }
      }
    } catch {
      // Ignore startup cleanup failure if folder unavailable
    }
  }

  listTransfers(): ServerTransferRecord[] {
    return Array.from(this.transfers.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  upsertExternalTransfer(record: ServerTransferRecord): void {
    this.transfers.set(record.transferId, record);
  }

  registerAbortHandler(transferId: string, handler: () => void): void {
    this.abortHandlers.set(transferId, handler);
  }

  clearAbortHandler(transferId: string): void {
    this.abortHandlers.delete(transferId);
  }

  cancelTransfer(transferId: string): boolean {
    const handler = this.abortHandlers.get(transferId);
    if (!handler) return false;
    handler();
    return true;
  }

  tryAcquireTransferSlot(sessionId: string): boolean {
    const current = this.activePerSession.get(sessionId) ?? 0;
    if (current >= MAX_CONCURRENT_TRANSFERS) {
      return false;
    }
    this.activePerSession.set(sessionId, current + 1);
    return true;
  }

  releaseTransferSlot(sessionId: string): void {
    const current = this.activePerSession.get(sessionId) ?? 0;
    if (current <= 1) {
      this.activePerSession.delete(sessionId);
    } else {
      this.activePerSession.set(sessionId, current - 1);
    }
  }

  // --- Incoming File Approval Flow ---
  createIncomingApproval(params: {
    sessionId: string;
    deviceId: string;
    deviceName: string;
    files: Array<{ fileName: string; fileSizeBytes: number }>;
  }): PublicIncomingApproval {
    this.pruneApprovals();
    const now = Date.now();
    const approvalId = crypto.randomUUID();
    const sanitizedFiles: IncomingFileItem[] = params.files.map((f) => ({
      fileName: f.fileName,
      sanitizedName: sanitizeFilename(f.fileName),
      fileSizeBytes: f.fileSizeBytes,
    }));

    const record: IncomingApprovalRecord = {
      approvalId,
      sessionId: params.sessionId,
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      files: sanitizedFiles,
      status: 'pending',
      createdAt: now,
      expiresAt: now + APPROVAL_TTL_MS,
    };

    this.incomingApprovals.set(approvalId, record);
    return toPublicApproval(record);
  }

  getPendingIncomingApprovals(): PublicIncomingApproval[] {
    this.pruneApprovals();
    const pending: PublicIncomingApproval[] = [];
    for (const rec of this.incomingApprovals.values()) {
      if (rec.status === 'pending') {
        pending.push(toPublicApproval(rec));
      }
    }
    return pending.sort((a, b) => b.createdAt - a.createdAt);
  }

  approveIncoming(approvalId: string): {
    approval: PublicIncomingApproval;
    sessionId: string;
    grants: ApprovedUploadGrant[];
  } | null {
    const now = Date.now();
    this.pruneApprovals(now);
    const rec = this.incomingApprovals.get(approvalId);
    if (!rec || rec.status !== 'pending' || rec.expiresAt <= now) {
      return null;
    }

    rec.status = 'approved';
    const grants: ApprovedUploadGrant[] = rec.files.map((file) => {
      const grantId = crypto.randomUUID();
      const grantToken = crypto.randomBytes(24).toString('base64url');
      this.uploadGrants.set(grantId, {
        grantId,
        grantHash: hashToken(grantToken),
        sessionId: rec.sessionId,
        sanitizedName: file.sanitizedName,
        fileSizeBytes: file.fileSizeBytes,
        expiresAt: now + GRANT_TTL_MS,
      });
      return {
        fileName: file.fileName,
        sanitizedName: file.sanitizedName,
        fileSizeBytes: file.fileSizeBytes,
        grantToken,
      };
    });

    rec.grants = grants;
    return {
      approval: toPublicApproval(rec),
      sessionId: rec.sessionId,
      grants,
    };
  }

  rejectIncoming(approvalId: string): {
    approval: PublicIncomingApproval;
    sessionId: string;
  } | null {
    this.pruneApprovals();
    const rec = this.incomingApprovals.get(approvalId);
    if (!rec || rec.status !== 'pending') {
      return null;
    }
    rec.status = 'rejected';
    rec.grants = undefined;
    return {
      approval: toPublicApproval(rec),
      sessionId: rec.sessionId,
    };
  }

  getIncomingApprovalStatus(
    approvalId: string,
    sessionId: string,
  ): { status: PublicIncomingApproval['status']; grants?: ApprovedUploadGrant[] } | null {
    this.pruneApprovals();
    const rec = this.incomingApprovals.get(approvalId);
    if (!rec || rec.sessionId !== sessionId) return null;

    if (rec.status === 'approved' && rec.grants) {
      const grants = rec.grants;
      rec.grants = undefined;
      return { status: 'approved', grants };
    }
    return { status: rec.status };
  }

  consumeUploadGrant(params: {
    grantToken: string;
    sessionId: string;
    sanitizedName: string;
    fileSizeBytes: number;
  }): boolean {
    const now = Date.now();
    this.pruneApprovals(now);
    const candidateHash = hashToken(params.grantToken);

    let matchedId: string | null = null;
    for (const grant of this.uploadGrants.values()) {
      const hashMatch =
        candidateHash.length === grant.grantHash.length &&
        crypto.timingSafeEqual(candidateHash, grant.grantHash);
      if (
        hashMatch &&
        grant.sessionId === params.sessionId &&
        grant.sanitizedName === params.sanitizedName &&
        grant.fileSizeBytes === params.fileSizeBytes &&
        grant.expiresAt > now
      ) {
        matchedId = grant.grantId;
      }
    }

    if (!matchedId) return false;
    this.uploadGrants.delete(matchedId);
    return true;
  }

  pruneApprovals(now = Date.now()): PublicIncomingApproval[] {
    const expired: PublicIncomingApproval[] = [];
    for (const [id, rec] of this.incomingApprovals.entries()) {
      if (rec.status === 'pending' && rec.expiresAt <= now) {
        rec.status = 'expired';
        expired.push(toPublicApproval(rec));
      } else if (rec.status !== 'pending' && rec.expiresAt + 5 * 60 * 1000 <= now) {
        this.incomingApprovals.delete(id);
      }
    }
    for (const [id, grant] of this.uploadGrants.entries()) {
      if (grant.expiresAt <= now) {
        this.uploadGrants.delete(id);
      }
    }
    return expired;
  }

  async handleStreamingUpload(params: {
    rawRequest: IncomingMessage;
    sourceStream: NodeJS.ReadableStream;
    rawFileName: string;
    declaredSize: number;
    expectedSha256?: string;
    deviceId: string;
    deviceName: string;
    onProgress: (record: ServerTransferRecord) => void;
    onTouchSession: () => void;
  }): Promise<ServerTransferRecord> {
    const safeName = sanitizeFilename(params.rawFileName);
    const transferId = crypto.randomUUID();
    const tempName = `.fastdrop-${crypto.randomUUID()}.part`;
    const tempPath = path.join(this.destinationDir, tempName);
    assertPathInsideDir(this.destinationDir, tempPath);

    const startedAt = Date.now();
    const record: ServerTransferRecord = {
      transferId,
      direction: 'incoming',
      fileName: safeName,
      fileSizeBytes: params.declaredSize,
      bytesReceived: 0,
      progress: params.declaredSize === 0 ? 100 : 0,
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      status: 'uploading',
      speedBytesPerSec: 0,
      startedAt,
    };

    this.transfers.set(transferId, record);
    params.onProgress({ ...record });

    let aborted = false;
    const writeStream = fs.createWriteStream(tempPath, {
      flags: 'wx',
      highWaterMark: STREAM_HIGH_WATER_MARK,
    });
    const onAborted = () => {
      aborted = true;
      writeStream.destroy(new Error('Upload cancelled'));
    };
    params.rawRequest.on('aborted', onAborted);
    this.registerAbortHandler(transferId, onAborted);

    let lastEmitAt = startedAt;
    let lastSampleBytes = 0;
    let bytesReceived = 0;
    const hasher = crypto.createHash('sha256');

    const meter = new Transform({
      highWaterMark: STREAM_HIGH_WATER_MARK,
      transform(chunk: Buffer, _encoding, callback) {
        bytesReceived += chunk.length;
        if (bytesReceived > params.declaredSize) {
          callback(new Error('Uploaded bytes exceeded declared file size'));
          return;
        }

        hasher.update(chunk);

        const now = Date.now();
        record.bytesReceived = bytesReceived;
        record.progress =
          params.declaredSize === 0
            ? 100
            : Math.min(99, Math.floor((bytesReceived / params.declaredSize) * 100));

        const windowMs = now - lastEmitAt;
        if (windowMs >= PROGRESS_THROTTLE_MS) {
          const deltaBytes = bytesReceived - lastSampleBytes;
          record.speedBytesPerSec = Math.round(deltaBytes / (windowMs / 1000));
          lastSampleBytes = bytesReceived;
          lastEmitAt = now;
          params.onTouchSession();
          params.onProgress({ ...record });
        }

        callback(null, chunk);
      },
    });

    try {
      await pipeline(params.sourceStream, meter, writeStream);

      if (aborted || bytesReceived !== params.declaredSize) {
        throw new Error(
          aborted
            ? 'Upload cancelled'
            : `Incomplete upload: received ${bytesReceived} of ${params.declaredSize} bytes`,
        );
      }

      const actualDigest = hasher.digest();
      const actualHex = actualDigest.toString('hex');

      if (params.expectedSha256) {
        const expectedBuf = Buffer.from(params.expectedSha256.toLowerCase(), 'hex');
        if (
          expectedBuf.length !== actualDigest.length ||
          !crypto.timingSafeEqual(actualDigest, expectedBuf)
        ) {
          throw new Sha256MismatchError();
        }
      }

      const savedFileName = await this.finalizeWithLock(tempPath, safeName);

      const completedAt = Date.now();
      const elapsedSec = Math.max(0.05, (completedAt - startedAt) / 1000);
      record.status = 'completed';
      record.progress = 100;
      record.bytesReceived = bytesReceived;
      record.savedFileName = savedFileName;
      record.sha256 = actualHex;
      record.completedAt = completedAt;
      record.speedBytesPerSec = Math.round(bytesReceived / elapsedSec);

      params.onTouchSession();
      params.onProgress({ ...record });
      return { ...record };
    } catch (err) {
      await closeWriteStream(writeStream);
      await fs.promises.unlink(tempPath).catch(() => {});

      const message = err instanceof Error ? err.message : 'Upload failed';
      record.status = aborted ? 'cancelled' : 'failed';
      record.error = message;
      record.speedBytesPerSec = 0;
      record.completedAt = Date.now();
      params.onProgress({ ...record });

      throw err;
    } finally {
      this.clearAbortHandler(transferId);
      params.rawRequest.off('aborted', onAborted);
    }
  }

  private finalizeWithLock(tempPath: string, safeName: string): Promise<string> {
    const run = async (): Promise<string> => {
      const { finalPath, savedFileName } = await resolveUniqueDestinationPath(
        this.destinationDir,
        safeName,
      );
      await fs.promises.rename(tempPath, finalPath);
      return savedFileName;
    };

    const next = this.finalizeQueue.then(run, run);
    this.finalizeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
