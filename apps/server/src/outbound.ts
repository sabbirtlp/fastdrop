import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage } from 'node:http';
import { assertPathInsideDir, sanitizeFilename } from './uploads.js';

const STREAM_HIGH_WATER_MARK = 1024 * 1024;
const TICKET_TTL_MS = 60 * 1000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicOutboundFile {
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string;
  sharedAt: number;
}

interface OutboundFileRecord extends PublicOutboundFile {
  diskPath: string;
}

interface DownloadTicketRecord {
  ticketId: string;
  ticketHash: Buffer;
  fileId: string;
  sessionId: string;
  expiresAt: number;
  used: boolean;
}

function hashTicket(ticket: string): Buffer {
  return crypto.createHash('sha256').update(ticket, 'utf8').digest();
}

function safeTicketMatch(candidate: string, expectedHash: Buffer): boolean {
  if (!candidate) return false;
  const candidateHash = hashTicket(candidate);
  return (
    candidateHash.length === expectedHash.length &&
    crypto.timingSafeEqual(candidateHash, expectedHash)
  );
}

export function isValidFileId(fileId: string): boolean {
  return UUID_REGEX.test(fileId);
}

export function buildContentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function closeWriteStream(stream: fs.WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve) => {
    stream.once('close', () => resolve());
    stream.destroy();
  });
}

export class OutboundManager {
  readonly outboundDir: string;
  private files = new Map<string, OutboundFileRecord>();
  private tickets = new Map<string, DownloadTicketRecord>();

  constructor(baseDestinationDir: string) {
    this.outboundDir = path.join(baseDestinationDir, '.fastdrop-outbound');
    fs.mkdirSync(this.outboundDir, { recursive: true });
  }

  listFiles(): PublicOutboundFile[] {
    return Array.from(this.files.values())
      .map(({ fileId, fileName, fileSizeBytes, sha256, sharedAt }) => ({
        fileId,
        fileName,
        fileSizeBytes,
        sha256,
        sharedAt,
      }))
      .sort((a, b) => b.sharedAt - a.sharedAt);
  }

  getFile(fileId: string): OutboundFileRecord | null {
    if (!isValidFileId(fileId)) return null;
    return this.files.get(fileId) ?? null;
  }

  async stageFromDesktopStream(params: {
    rawRequest: IncomingMessage;
    sourceStream: NodeJS.ReadableStream;
    rawFileName: string;
    declaredSize: number;
  }): Promise<PublicOutboundFile> {
    const safeName = sanitizeFilename(params.rawFileName);
    const fileId = crypto.randomUUID();
    const tempPath = path.join(this.outboundDir, `${fileId}.part`);
    const finalPath = path.join(this.outboundDir, `${fileId}.bin`);
    assertPathInsideDir(this.outboundDir, tempPath);
    assertPathInsideDir(this.outboundDir, finalPath);

    let aborted = false;
    const writeStream = fs.createWriteStream(tempPath, {
      flags: 'wx',
      highWaterMark: STREAM_HIGH_WATER_MARK,
    });
    const onAborted = () => {
      aborted = true;
      writeStream.destroy(new Error('Desktop file staging cancelled'));
    };
    params.rawRequest.on('aborted', onAborted);

    let bytesReceived = 0;
    const hasher = crypto.createHash('sha256');
    const sizeGuard = new Transform({
      highWaterMark: STREAM_HIGH_WATER_MARK,
      transform(chunk: Buffer, _encoding, callback) {
        bytesReceived += chunk.length;
        if (bytesReceived > params.declaredSize) {
          callback(new Error('Staged file exceeded declared size'));
          return;
        }
        hasher.update(chunk);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(params.sourceStream, sizeGuard, writeStream);

      if (aborted || bytesReceived !== params.declaredSize) {
        throw new Error('Incomplete desktop file staging');
      }

      await fs.promises.rename(tempPath, finalPath);
      const sha256 = hasher.digest('hex');

      const record: OutboundFileRecord = {
        fileId,
        fileName: safeName,
        fileSizeBytes: bytesReceived,
        sha256,
        sharedAt: Date.now(),
        diskPath: finalPath,
      };
      this.files.set(fileId, record);

      return {
        fileId: record.fileId,
        fileName: record.fileName,
        fileSizeBytes: record.fileSizeBytes,
        sha256: record.sha256,
        sharedAt: record.sharedAt,
      };
    } catch (err) {
      await closeWriteStream(writeStream);
      await fs.promises.unlink(tempPath).catch(() => {});
      throw err;
    } finally {
      params.rawRequest.off('aborted', onAborted);
    }
  }

  async removeFile(fileId: string): Promise<boolean> {
    if (!isValidFileId(fileId)) return false;
    const record = this.files.get(fileId);
    if (!record) return false;
    this.files.delete(fileId);
    await fs.promises.unlink(record.diskPath).catch(() => {});
    return true;
  }

  createReadStream(record: OutboundFileRecord): fs.ReadStream {
    assertPathInsideDir(this.outboundDir, record.diskPath);
    return fs.createReadStream(record.diskPath, {
      highWaterMark: STREAM_HIGH_WATER_MARK,
    });
  }

  createDownloadTicket(fileId: string, sessionId: string): { ticket: string; expiresAt: number } | null {
    this.pruneTickets();
    if (!this.getFile(fileId)) return null;

    const ticketId = crypto.randomUUID();
    const ticket = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + TICKET_TTL_MS;

    this.tickets.set(ticketId, {
      ticketId,
      ticketHash: hashTicket(ticket),
      fileId,
      sessionId,
      expiresAt,
      used: false,
    });

    return { ticket, expiresAt };
  }

  consumeDownloadTicket(fileId: string, ticket: string): { sessionId: string } | null {
    const now = Date.now();
    this.pruneTickets(now);
    if (!isValidFileId(fileId)) return null;

    let matched: DownloadTicketRecord | null = null;
    for (const record of this.tickets.values()) {
      if (
        safeTicketMatch(ticket, record.ticketHash) &&
        record.fileId === fileId &&
        !record.used &&
        record.expiresAt > now
      ) {
        matched = record;
      }
    }

    if (!matched) return null;
    matched.used = true;
    this.tickets.delete(matched.ticketId);
    return { sessionId: matched.sessionId };
  }

  pruneTickets(now = Date.now()): void {
    for (const [id, record] of this.tickets.entries()) {
      if (record.used || record.expiresAt <= now) {
        this.tickets.delete(id);
      }
    }
  }

  async cleanupAll(): Promise<void> {
    this.files.clear();
    this.tickets.clear();
    await fs.promises.rm(this.outboundDir, { recursive: true, force: true }).catch(() => {});
  }
}

