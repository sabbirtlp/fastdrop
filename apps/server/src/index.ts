import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { DiscoveryManager } from './discovery.js';
import { getLanAddresses } from './network.js';
import { buildContentDisposition, isValidFileId, OutboundManager } from './outbound.js';
import { isLoopbackIp, PairingManager, type PublicSession } from './pairing.js';
import {
  isAllowedWsOrigin,
  isTrustedNetworkClient,
  loadOptionalTlsConfig,
  SlidingWindowRateLimiter,
} from './security.js';
import {
  checkDiskSpace,
  isValidSha256Hex,
  MAX_CONCURRENT_TRANSFERS,
  MAX_FILE_SIZE_BYTES,
  sanitizeFilename,
  Sha256MismatchError,
  TransferManager,
  type ServerTransferRecord,
} from './uploads.js';
import { WsHub } from './wsHub.js';

const DEFAULT_PORT = 47821;
const PORT = Number(process.env.PORT ?? DEFAULT_PORT);
const HOST = process.env.HOST ?? '0.0.0.0';
const WS_AUTH_TIMEOUT_MS = 5000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');

function buildHealthPayload() {
  return {
    status: 'ok',
    service: 'fastdrop-server',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  };
}

function extractBearerToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  return token || null;
}

export function buildServer() {
  const tlsConfig = loadOptionalTlsConfig();
  const app = Fastify({
    ...(tlsConfig ? { https: tlsConfig } : {}),
    logger: {
      redact: [
        'req.headers.authorization',
        'req.headers["x-claim-secret"]',
        'req.headers["x-upload-grant"]',
      ],
      serializers: {
        req(request) {
          const cleanUrl = request.url?.replace(/([?&]ticket=)[^&]+/gi, '$1[REDACTED]');
          return {
            method: request.method,
            url: cleanUrl,
            host: request.headers.host,
            remoteAddress: request.ip,
            remotePort: request.socket?.remotePort,
          };
        },
      },
    },
  });

  const pairing = new PairingManager();
  const transfers = new TransferManager();
  const outbound = new OutboundManager(transfers.destinationDir);
  const wsHub = new WsHub();
  const desktopName = os.hostname();

  const pairingRequestLimiter = new SlidingWindowRateLimiter(5, 60_000);
  const pairingStatusLimiter = new SlidingWindowRateLimiter(60, 60_000);

  const discovery = new DiscoveryManager((peers, status) => {
    wsHub.broadcastToDesktop('discovery:updated', { peers, status });
  });

  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    done(null, payload);
  });

  // Restrict server access to loopback and active non-virtual LAN subnets
  app.addHook('onRequest', async (request, reply) => {
    if (!isTrustedNetworkClient(request.ip)) {
      return reply.code(403).send({
        error: 'Access restricted to trusted local network interfaces.',
      });
    }
  });

  const cleanupTimer = setInterval(() => {
    const { expiredRequests, expiredSessions } = pairing.pruneExpired();
    for (const req of expiredRequests) {
      wsHub.notifyPairingRejected(req.requestId, 'expired');
      wsHub.broadcastToDesktop('pairing:updated', req);
    }
    for (const session of expiredSessions) {
      wsHub.disconnectSession(session.sessionId, 'expired');
    }
    if (expiredSessions.length > 0) {
      wsHub.broadcastToDesktop('sessions:updated', pairing.listSessions());
    }

    const expiredApprovals = transfers.pruneApprovals();
    for (const approval of expiredApprovals) {
      wsHub.broadcastToDesktop('incoming:updated', approval);
    }
  }, 15_000);
  cleanupTimer.unref();

  app.addHook('onListen', async () => {
    const addr = app.server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : PORT;
    discovery.start({ deviceName: desktopName, port: boundPort });
  });

  app.addHook('onClose', async () => {
    clearInterval(cleanupTimer);
    await discovery.stop();
    await outbound.cleanupAll();
  });

  function requireDesktopHost(request: FastifyRequest, reply: FastifyReply): boolean {
    if (!isLoopbackIp(request.ip)) {
      void reply.code(403).send({
        error: 'Desktop host controls are only accessible from localhost.',
      });
      return false;
    }
    return true;
  }

  function requireSession(request: FastifyRequest, reply: FastifyReply): PublicSession | null {
    const token = extractBearerToken(request);
    if (!token) {
      void reply.code(401).send({
        error: 'Authentication required. Anonymous access is not allowed.',
      });
      return null;
    }
    const session = pairing.authenticateSession(token);
    if (!session) {
      void reply.code(401).send({
        error: 'Session is invalid, expired, or revoked.',
      });
      return null;
    }
    return session;
  }

  app.register(fastifyWebsocket, {
    options: {
      maxPayload: 64 * 1024,
    },
  });

  app.get('/health', async () => buildHealthPayload());
  app.get('/api/health', async () => buildHealthPayload());

  // Avoid exposing private network details unnecessarily to unauthenticated remote callers
  app.get('/api/info', async (request) => {
    const desktopHost = isLoopbackIp(request.ip);
    return {
      deviceName: desktopName,
      port: PORT,
      isDesktopHost: desktopHost,
      tlsEnabled: Boolean(tlsConfig),
      maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
      maxConcurrentTransfers: MAX_CONCURRENT_TRANSFERS,
      ...(desktopHost
        ? {
            lanAddresses: getLanAddresses(),
            destinationDir: transfers.destinationDir,
          }
        : {}),
    };
  });

  // --- Local Device Discovery (mDNS + manual fallback) ---
  app.get('/api/discovery/devices', async (request, reply) => {
    if (!requireDesktopHost(request, reply)) return;
    return {
      peers: discovery.listPeers(),
      status: discovery.getStatus(),
    };
  });

  app.post<{ Body: { target?: string } }>(
    '/api/discovery/manual',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const target = request.body?.target;
      if (!target || typeof target !== 'string') {
        return reply.code(400).send({ error: 'LAN IP address is required.' });
      }
      try {
        const peer = await discovery.probeManualPeer(target);
        return { peer };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not reach peer';
        return reply.code(400).send({ error: message });
      }
    },
  );

  app.delete<{ Params: { instanceId: string } }>(
    '/api/discovery/manual/:instanceId',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const removed = discovery.removeManualPeer(request.params.instanceId);
      if (!removed) {
        return reply.code(404).send({ error: 'Manual peer not found.' });
      }
      return { ok: true };
    },
  );

  // --- Desktop-only pairing & session controls ---
  app.post('/api/pairing/tokens', async (request, reply) => {
    if (!requireDesktopHost(request, reply)) return;
    const created = pairing.createPairingToken();
    return {
      tokenId: created.tokenId,
      pairingToken: created.pairingToken,
      expiresAt: created.expiresAt,
    };
  });

  app.get('/api/pairing/requests', async (request, reply) => {
    if (!requireDesktopHost(request, reply)) return;
    return { requests: pairing.getPendingRequests() };
  });

  app.post<{ Params: { requestId: string } }>(
    '/api/pairing/requests/:requestId/approve',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const result = pairing.approveRequest(request.params.requestId);
      if (!result) {
        return reply.code(404).send({ error: 'Pairing request not found or expired.' });
      }

      const deliveredViaWs = wsHub.notifyPairingApproved(request.params.requestId, {
        deviceId: result.session.deviceId,
        sessionToken: result.sessionToken,
        desktopName,
      });

      if (deliveredViaWs) {
        pairing.claimRequestStatus(request.params.requestId, '');
      }

      wsHub.broadcastToDesktop('pairing:updated', result.publicRequest);
      wsHub.broadcastToDesktop('sessions:updated', pairing.listSessions());

      return {
        request: result.publicRequest,
        session: result.session,
      };
    },
  );

  app.post<{ Params: { requestId: string } }>(
    '/api/pairing/requests/:requestId/reject',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const updated = pairing.rejectRequest(request.params.requestId);
      if (!updated) {
        return reply.code(404).send({ error: 'Pairing request not found or already resolved.' });
      }

      wsHub.notifyPairingRejected(request.params.requestId, 'rejected');
      wsHub.broadcastToDesktop('pairing:updated', updated);

      return { request: updated };
    },
  );

  app.get('/api/sessions', async (request, reply) => {
    if (!requireDesktopHost(request, reply)) return;
    return { sessions: pairing.listSessions() };
  });

  app.delete<{ Params: { sessionId: string } }>(
    '/api/sessions/:sessionId',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const revoked = pairing.revokeSession(request.params.sessionId);
      if (!revoked) {
        return reply.code(404).send({ error: 'Session not found.' });
      }

      wsHub.disconnectSession(revoked.sessionId, 'revoked');
      wsHub.broadcastToDesktop('sessions:updated', pairing.listSessions());

      return { revoked };
    },
  );

  // --- Incoming File Approval & Streaming Upload ---
  app.post<{ Body: { files?: Array<{ fileName?: string; fileSizeBytes?: number }> } }>(
    '/api/transfers/request',
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;

      const rawFiles = request.body?.files;
      if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > 100) {
        return reply.code(400).send({ error: 'Provide between 1 and 100 files for approval.' });
      }

      const files: Array<{ fileName: string; fileSizeBytes: number }> = [];
      let totalBytes = 0;

      for (const item of rawFiles) {
        if (
          !item ||
          typeof item.fileName !== 'string' ||
          !item.fileName.trim() ||
          typeof item.fileSizeBytes !== 'number' ||
          !Number.isSafeInteger(item.fileSizeBytes) ||
          item.fileSizeBytes < 0
        ) {
          return reply.code(400).send({ error: 'Invalid file entry in approval request.' });
        }
        if (item.fileSizeBytes > MAX_FILE_SIZE_BYTES) {
          return reply.code(413).send({
            error: `File "${item.fileName}" exceeds maximum allowed size (${MAX_FILE_SIZE_BYTES} bytes).`,
          });
        }
        totalBytes += item.fileSizeBytes;
        files.push({ fileName: item.fileName, fileSizeBytes: item.fileSizeBytes });
      }

      const space = await checkDiskSpace(transfers.destinationDir, totalBytes);
      if (!space.ok) {
        return reply.code(507).send({
          error: 'Insufficient disk space on desktop destination drive.',
          availableBytes: space.availableBytes,
        });
      }

      const approval = transfers.createIncomingApproval({
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        deviceName: session.deviceName,
        files,
      });

      wsHub.broadcastToDesktop('incoming:requested', approval);

      return {
        approvalId: approval.approvalId,
        expiresAt: approval.expiresAt,
        status: approval.status,
      };
    },
  );

  app.get<{ Params: { approvalId: string } }>(
    '/api/transfers/approvals/:approvalId/status',
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;
      const result = transfers.getIncomingApprovalStatus(
        request.params.approvalId,
        session.sessionId,
      );
      if (!result) {
        return reply.code(404).send({ error: 'Incoming approval request not found.' });
      }
      return result;
    },
  );

  app.post<{ Params: { approvalId: string } }>(
    '/api/transfers/approvals/:approvalId/approve',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const result = transfers.approveIncoming(request.params.approvalId);
      if (!result) {
        return reply.code(404).send({ error: 'Incoming approval request not found or expired.' });
      }

      const delivered = wsHub.notifySession(result.sessionId, 'incoming:approved', {
        approvalId: result.approval.approvalId,
        grants: result.grants,
      });
      if (delivered) {
        // Clear pending grants from approval record once delivered via WS
        transfers.getIncomingApprovalStatus(result.approval.approvalId, result.sessionId);
      }

      wsHub.broadcastToDesktop('incoming:updated', result.approval);
      return { approval: result.approval };
    },
  );

  app.post<{ Params: { approvalId: string } }>(
    '/api/transfers/approvals/:approvalId/reject',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const result = transfers.rejectIncoming(request.params.approvalId);
      if (!result) {
        return reply.code(404).send({ error: 'Incoming approval request not found.' });
      }

      wsHub.notifySession(result.sessionId, 'incoming:rejected', {
        approvalId: result.approval.approvalId,
      });
      wsHub.broadcastToDesktop('incoming:updated', result.approval);
      return { approval: result.approval };
    },
  );

  app.get('/api/transfers', async (request, reply) => {
    if (!requireDesktopHost(request, reply)) return;
    return { transfers: transfers.listTransfers() };
  });

  app.post<{ Params: { transferId: string } }>(
    '/api/transfers/:transferId/cancel',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      const cancelled = transfers.cancelTransfer(request.params.transferId);
      if (!cancelled) {
        return reply.code(404).send({ error: 'Active transfer not found.' });
      }
      return { ok: true };
    },
  );

  app.post(
    '/api/transfers/upload',
    {
      bodyLimit: Math.max(MAX_FILE_SIZE_BYTES, 1024 * 1024),
    },
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;

      const rawFileName = request.headers['x-file-name'];
      if (!rawFileName || typeof rawFileName !== 'string') {
        return reply.code(400).send({ error: 'Missing x-file-name header.' });
      }

      const rawSizeHeader = request.headers['x-file-size'] ?? request.headers['content-length'];
      const declaredSize = Number(rawSizeHeader);
      if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
        return reply.code(400).send({ error: 'Invalid or missing file size.' });
      }

      if (declaredSize > MAX_FILE_SIZE_BYTES) {
        return reply.code(413).send({
          error: `File exceeds maximum allowed size (${MAX_FILE_SIZE_BYTES} bytes).`,
        });
      }

      const uploadGrant = request.headers['x-upload-grant'];
      if (!uploadGrant || typeof uploadGrant !== 'string') {
        return reply.code(403).send({
          error: 'Explicit desktop approval grant (x-upload-grant) is required.',
        });
      }

      const sanitizedName = sanitizeFilename(rawFileName);
      const grantValid = transfers.consumeUploadGrant({
        grantToken: uploadGrant,
        sessionId: session.sessionId,
        sanitizedName,
        fileSizeBytes: declaredSize,
      });

      if (!grantValid) {
        return reply.code(403).send({
          error: 'Upload grant is invalid, expired, mismatched, or already used.',
        });
      }

      const expectedSha256Header = request.headers['x-file-sha256'];
      let expectedSha256: string | undefined;
      if (expectedSha256Header !== undefined) {
        if (typeof expectedSha256Header !== 'string' || !isValidSha256Hex(expectedSha256Header)) {
          return reply.code(400).send({ error: 'Invalid x-file-sha256 digest format.' });
        }
        expectedSha256 = expectedSha256Header;
      }

      const space = await checkDiskSpace(transfers.destinationDir, declaredSize);
      if (!space.ok) {
        return reply.code(507).send({
          error: 'Insufficient disk space on desktop destination drive.',
          availableBytes: space.availableBytes,
        });
      }

      if (!transfers.tryAcquireTransferSlot(session.sessionId)) {
        return reply.code(429).send({
          error: `Concurrent transfer limit reached (max ${MAX_CONCURRENT_TRANSFERS}).`,
        });
      }

      try {
        const completed = await transfers.handleStreamingUpload({
          rawRequest: request.raw,
          sourceStream: request.body as NodeJS.ReadableStream,
          rawFileName,
          declaredSize,
          expectedSha256,
          deviceId: session.deviceId,
          deviceName: session.deviceName,
          onTouchSession: () => pairing.touchSession(session.sessionId),
          onProgress: (record) => {
            wsHub.broadcastToDesktop('transfer:updated', record);
          },
        });

        return reply.code(201).send({ transfer: completed });
      } catch (err) {
        if (err instanceof Sha256MismatchError) {
          return reply.code(422).send({ error: err.message });
        }
        const message = err instanceof Error ? err.message : 'Upload failed';
        if (request.raw.aborted) {
          return reply.code(499).send({ error: 'Upload cancelled' });
        }
        return reply.code(400).send({ error: message });
      } finally {
        transfers.releaseTransferSlot(session.sessionId);
      }
    },
  );

  // --- Desktop-to-Mobile Outbound Files ---
  app.post(
    '/api/outbound/upload',
    {
      bodyLimit: Math.max(MAX_FILE_SIZE_BYTES, 1024 * 1024),
    },
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;

      const rawFileName = request.headers['x-file-name'];
      if (!rawFileName || typeof rawFileName !== 'string') {
        return reply.code(400).send({ error: 'Missing x-file-name header.' });
      }

      const rawSizeHeader = request.headers['x-file-size'] ?? request.headers['content-length'];
      const declaredSize = Number(rawSizeHeader);
      if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
        return reply.code(400).send({ error: 'Invalid or missing file size.' });
      }

      if (declaredSize > MAX_FILE_SIZE_BYTES) {
        return reply.code(413).send({
          error: `File exceeds maximum allowed size (${MAX_FILE_SIZE_BYTES} bytes).`,
        });
      }

      const space = await checkDiskSpace(outbound.outboundDir, declaredSize);
      if (!space.ok) {
        return reply.code(507).send({
          error: 'Insufficient disk space to stage outbound file.',
          availableBytes: space.availableBytes,
        });
      }

      try {
        const file = await outbound.stageFromDesktopStream({
          rawRequest: request.raw,
          sourceStream: request.body as NodeJS.ReadableStream,
          rawFileName,
          declaredSize,
        });

        const list = outbound.listFiles();
        wsHub.broadcastToDesktop('outbound:updated', list);
        wsHub.broadcastToSessions('outbound:updated', list);
        return reply.code(201).send({ file });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to stage file';
        return reply.code(400).send({ error: message });
      }
    },
  );

  app.delete<{ Params: { fileId: string } }>(
    '/api/outbound/:fileId',
    async (request, reply) => {
      if (!requireDesktopHost(request, reply)) return;
      if (!isValidFileId(request.params.fileId)) {
        return reply.code(400).send({ error: 'Invalid file ID.' });
      }
      const removed = await outbound.removeFile(request.params.fileId);
      if (!removed) {
        return reply.code(404).send({ error: 'Shared file not found.' });
      }
      const list = outbound.listFiles();
      wsHub.broadcastToDesktop('outbound:updated', list);
      wsHub.broadcastToSessions('outbound:updated', list);
      return { ok: true };
    },
  );

  app.get('/api/outbound', async (request, reply) => {
    if (!isLoopbackIp(request.ip)) {
      const session = requireSession(request, reply);
      if (!session) return;
    }
    return { files: outbound.listFiles() };
  });

  app.post<{ Params: { fileId: string } }>(
    '/api/outbound/:fileId/ticket',
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;
      if (!isValidFileId(request.params.fileId)) {
        return reply.code(400).send({ error: 'Invalid file ID.' });
      }
      const issued = outbound.createDownloadTicket(request.params.fileId, session.sessionId);
      if (!issued) {
        return reply.code(404).send({ error: 'Shared file not found.' });
      }
      return issued;
    },
  );

  app.get<{ Params: { fileId: string }; Querystring: { ticket?: string } }>(
    '/api/outbound/:fileId/download',
    async (request, reply) => {
      if (!isValidFileId(request.params.fileId)) {
        return reply.code(400).send({ error: 'Invalid file ID.' });
      }

      let session: PublicSession | null = null;
      const bearer = extractBearerToken(request);
      if (bearer) {
        session = pairing.authenticateSession(bearer);
      } else if (typeof request.query?.ticket === 'string') {
        const consumed = outbound.consumeDownloadTicket(request.params.fileId, request.query.ticket);
        if (consumed) {
          session = pairing.getSessionById(consumed.sessionId);
        }
      }

      if (!session) {
        return reply.code(401).send({
          error: 'Authentication required. Valid session or single-use ticket required.',
        });
      }

      const record = outbound.getFile(request.params.fileId);
      if (!record) {
        return reply.code(404).send({ error: 'Shared file not found.' });
      }

      if (!transfers.tryAcquireTransferSlot(session.sessionId)) {
        return reply.code(429).send({
          error: `Concurrent transfer limit reached (max ${MAX_CONCURRENT_TRANSFERS}).`,
        });
      }

      const fileStream = outbound.createReadStream(record);
      const transferId = crypto.randomUUID();
      const startedAt = Date.now();
      let bytesSent = 0;
      let lastSampleBytes = 0;
      let lastEmitAt = startedAt;
      let settled = false;
      let slotReleased = false;

      const releaseSlot = () => {
        if (!slotReleased) {
          slotReleased = true;
          transfers.releaseTransferSlot(session.sessionId);
        }
      };

      const transferRecord: ServerTransferRecord = {
        transferId,
        direction: 'outgoing',
        fileName: record.fileName,
        fileSizeBytes: record.fileSizeBytes,
        bytesReceived: 0,
        progress: record.fileSizeBytes === 0 ? 100 : 0,
        deviceId: session.deviceId,
        deviceName: session.deviceName,
        status: 'downloading',
        speedBytesPerSec: 0,
        sha256: record.sha256,
        startedAt,
      };

      transfers.upsertExternalTransfer({ ...transferRecord });
      wsHub.broadcastToDesktop('transfer:updated', { ...transferRecord });

      const cancelDownload = () => {
        if (!settled) {
          settled = true;
          fileStream.destroy();
          meter.destroy();
          transferRecord.status = 'cancelled';
          transferRecord.speedBytesPerSec = 0;
          transferRecord.completedAt = Date.now();
          transferRecord.error = 'Download cancelled';
          transfers.clearAbortHandler(transferId);
          releaseSlot();
          transfers.upsertExternalTransfer({ ...transferRecord });
          wsHub.broadcastToDesktop('transfer:updated', { ...transferRecord });
        }
      };

      transfers.registerAbortHandler(transferId, cancelDownload);

      const meter = new Transform({
        highWaterMark: 1024 * 1024,
        transform(chunk: Buffer, _encoding, callback) {
          bytesSent += chunk.length;
          const now = Date.now();
          transferRecord.bytesReceived = bytesSent;
          transferRecord.progress =
            record.fileSizeBytes === 0
              ? 100
              : Math.min(99, Math.floor((bytesSent / record.fileSizeBytes) * 100));

          const windowMs = now - lastEmitAt;
          if (windowMs >= 250) {
            const deltaBytes = bytesSent - lastSampleBytes;
            transferRecord.speedBytesPerSec = Math.round(deltaBytes / (windowMs / 1000));
            lastSampleBytes = bytesSent;
            lastEmitAt = now;
            pairing.touchSession(session.sessionId);
            transfers.upsertExternalTransfer({ ...transferRecord });
            wsHub.broadcastToDesktop('transfer:updated', { ...transferRecord });
          }

          callback(null, chunk);
        },
      });

      reply.raw.on('close', () => {
        if (!settled && !reply.raw.writableEnded) {
          cancelDownload();
        }
      });

      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': buildContentDisposition(record.fileName),
        'Content-Length': String(record.fileSizeBytes),
        'X-File-SHA256': record.sha256,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });

      try {
        await pipeline(fileStream, meter, reply.raw);

        if (!settled) {
          settled = true;
          const completedAt = Date.now();
          const elapsedSec = Math.max(0.05, (completedAt - startedAt) / 1000);
          transferRecord.status = 'completed';
          transferRecord.progress = 100;
          transferRecord.bytesReceived = bytesSent;
          transferRecord.completedAt = completedAt;
          transferRecord.speedBytesPerSec = Math.round(bytesSent / elapsedSec);
          transfers.clearAbortHandler(transferId);
          releaseSlot();
          pairing.touchSession(session.sessionId);
          transfers.upsertExternalTransfer({ ...transferRecord });
          wsHub.broadcastToDesktop('transfer:updated', { ...transferRecord });
        }
      } catch {
        if (!settled) {
          settled = true;
          fileStream.destroy();
          meter.destroy();
          const wasClosed = reply.raw.destroyed || reply.raw.closed;
          transferRecord.status = wasClosed ? 'cancelled' : 'failed';
          transferRecord.speedBytesPerSec = 0;
          transferRecord.completedAt = Date.now();
          transferRecord.error = wasClosed ? 'Download cancelled' : 'Download stream failed';
          transfers.clearAbortHandler(transferId);
          releaseSlot();
          transfers.upsertExternalTransfer({ ...transferRecord });
          wsHub.broadcastToDesktop('transfer:updated', { ...transferRecord });
        }
      }
    },
  );

  // --- Mobile pairing endpoints (rate-limited) ---
  app.post<{ Body: { token?: string; deviceName?: string } }>(
    '/api/pairing/request',
    async (request, reply) => {
      const rate = pairingRequestLimiter.check(request.ip);
      if (!rate.allowed) {
        return reply
          .code(429)
          .header('Retry-After', String(rate.retryAfterSeconds))
          .send({
            error: `Too many pairing requests. Try again in ${rate.retryAfterSeconds}s.`,
          });
      }

      const token = request.body?.token;
      const deviceName = request.body?.deviceName ?? 'Mobile Device';

      if (!token || typeof token !== 'string') {
        return reply.code(400).send({ error: 'Pairing token is required.' });
      }

      const created = pairing.requestPairing({
        token,
        deviceName,
        userAgent: request.headers['user-agent'],
        ip: request.ip,
      });

      if (!created) {
        return reply.code(400).send({
          error: 'Pairing token is invalid, expired, or has already been used.',
        });
      }

      wsHub.broadcastToDesktop('pairing:requested', created.publicRequest);

      return {
        requestId: created.requestId,
        deviceId: created.deviceId,
        claimSecret: created.claimSecret,
        expiresAt: created.expiresAt,
        status: 'pending',
        desktopName,
      };
    },
  );

  app.get<{ Params: { requestId: string } }>(
    '/api/pairing/requests/:requestId/status',
    async (request, reply) => {
      const rate = pairingStatusLimiter.check(request.ip);
      if (!rate.allowed) {
        return reply
          .code(429)
          .header('Retry-After', String(rate.retryAfterSeconds))
          .send({ error: 'Too many status requests.' });
      }

      const claimSecret = request.headers['x-claim-secret'];
      if (!claimSecret || typeof claimSecret !== 'string') {
        return reply.code(401).send({ error: 'Claim secret required.' });
      }

      const result = pairing.claimRequestStatus(request.params.requestId, claimSecret);
      if (!result) {
        return reply.code(404).send({ error: 'Pairing request not found.' });
      }

      return {
        ...result,
        desktopName,
      };
    },
  );

  // --- Authenticated session routes (no anonymous access) ---
  app.get('/api/session/me', async (request, reply) => {
    const session = requireSession(request, reply);
    if (!session) return;
    return { session, desktopName };
  });

  app.post('/api/session/logout', async (request, reply) => {
    const session = requireSession(request, reply);
    if (!session) return;
    pairing.revokeSession(session.sessionId);
    wsHub.disconnectSession(session.sessionId, 'revoked');
    wsHub.broadcastToDesktop('sessions:updated', pairing.listSessions());
    return { ok: true };
  });

  // --- WebSocket live status & pairing channel (origin & auth validated) ---
  app.register(async (wsApp) => {
    wsApp.get('/ws', { websocket: true }, (socket, request) => {
      if (!isAllowedWsOrigin(request.headers.origin, request.headers.host)) {
        socket.close(4003, 'Origin not allowed');
        return;
      }

      let authenticated = false;
      const authTimer = setTimeout(() => {
        if (!authenticated) {
          socket.close(4008, 'Authentication timeout');
        }
      }, WS_AUTH_TIMEOUT_MS);

      socket.on('close', () => {
        clearTimeout(authTimer);
      });

      socket.on('message', (raw: Buffer) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        } catch {
          return;
        }

        if (authenticated) {
          return;
        }

        if (msg.type === 'desktop:subscribe') {
          if (!isLoopbackIp(request.ip)) {
            socket.send(
              JSON.stringify({
                type: 'error',
                data: { message: 'Desktop WebSocket is only available on localhost.' },
              }),
            );
            socket.close(4003, 'forbidden');
            return;
          }

          authenticated = true;
          clearTimeout(authTimer);
          wsHub.addDesktopClient(socket);
          socket.send(
            JSON.stringify({
              type: 'desktop:init',
              data: {
                pendingRequests: pairing.getPendingRequests(),
                pendingIncomingApprovals: transfers.getPendingIncomingApprovals(),
                sessions: pairing.listSessions(),
                transfers: transfers.listTransfers(),
                outboundFiles: outbound.listFiles(),
                discovery: {
                  peers: discovery.listPeers(),
                  status: discovery.getStatus(),
                },
              },
            }),
          );
          return;
        }

        if (msg.type === 'pairing:subscribe') {
          const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
          const claimSecret = typeof msg.claimSecret === 'string' ? msg.claimSecret : '';
          const claim = pairing.claimRequestStatus(requestId, claimSecret);
          if (!claim) {
            socket.send(
              JSON.stringify({ type: 'error', data: { message: 'Invalid pairing claim.' } }),
            );
            socket.close(4001, 'unauthorized');
            return;
          }

          authenticated = true;
          clearTimeout(authTimer);

          if (claim.status === 'approved' && claim.sessionToken) {
            socket.send(
              JSON.stringify({
                type: 'pairing:approved',
                data: {
                  deviceId: claim.deviceId,
                  sessionToken: claim.sessionToken,
                  desktopName,
                },
              }),
            );
            return;
          }

          if (claim.status === 'rejected' || claim.status === 'expired') {
            socket.send(
              JSON.stringify({
                type: 'pairing:rejected',
                data: { requestId, reason: claim.status },
              }),
            );
            return;
          }

          wsHub.addPendingMobileClient(requestId, socket);
          return;
        }

        if (msg.type === 'session:subscribe') {
          const sessionToken = typeof msg.sessionToken === 'string' ? msg.sessionToken : '';
          const session = pairing.authenticateSession(sessionToken);
          if (!session) {
            socket.send(
              JSON.stringify({
                type: 'session:ended',
                data: { reason: 'expired' },
              }),
            );
            socket.close(4001, 'unauthorized');
            return;
          }

          authenticated = true;
          clearTimeout(authTimer);

          wsHub.addSessionClient(session.sessionId, socket, (online) => {
            pairing.setSessionOnline(session.sessionId, online);
            wsHub.broadcastToDesktop('sessions:updated', pairing.listSessions());
          });

          socket.send(
            JSON.stringify({
              type: 'session:ready',
              data: { session, desktopName, outboundFiles: outbound.listFiles() },
            }),
          );
        }
      });
    });
  });

  if (fs.existsSync(WEB_DIST_DIR)) {
    app.register(fastifyStatic, {
      root: WEB_DIST_DIR,
      prefix: '/',
    });

    app.setNotFoundHandler((request, reply) => {
      if (
        request.method === 'GET' &&
        !request.url.startsWith('/api/') &&
        request.url !== '/health' &&
        request.url !== '/ws'
      ) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not Found' });
    });
  } else {
    app.log.warn(
      { webDistDir: WEB_DIST_DIR },
      'Production frontend build not found. Run "npm run build:web" to serve the React app from Fastify.',
    );
  }

  return app;
}

function registerShutdownHandlers(app: ReturnType<typeof Fastify>) {
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info(`Received ${signal}, shutting down gracefully...`);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error(err, 'Error during server shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

async function start() {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    console.error(
      `Error: Invalid PORT "${process.env.PORT}". Must be an integer between 1 and 65535.`,
    );
    process.exit(1);
  }

  const app = buildServer();
  registerShutdownHandlers(app);

  try {
    await app.listen({ port: PORT, host: HOST });

    const scheme = process.env.FASTDROP_TLS_CERT ? 'https' : 'http';
    const lanAddresses = getLanAddresses();
    console.log('\nFastDrop server is running:');
    console.log(`  Local:   ${scheme}://localhost:${PORT}`);
    if (lanAddresses.length > 0) {
      for (const { name, address } of lanAddresses) {
        console.log(`  LAN:     ${scheme}://${address}:${PORT} (${name})`);
      }
    } else {
      console.log('  LAN:     No active IPv4 LAN adapter detected');
    }
    console.log(`  Health:  ${scheme}://localhost:${PORT}/health\n`);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EADDRINUSE') {
      console.error(
        `\nError: Port ${PORT} is already in use. Stop the other process or run with a different port (e.g. PORT=47822).\n`,
      );
    } else {
      app.log.error(err);
    }
    process.exit(1);
  }
}

start();
