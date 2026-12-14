import crypto from 'node:crypto';

export const PAIRING_TOKEN_TTL_MS = Math.max(
  100,
  Number(process.env.FASTDROP_PAIRING_TTL_MS ?? 2 * 60 * 1000),
);
export const PAIRING_REQUEST_TTL_MS = 2 * 60 * 1000;
export const SESSION_INACTIVITY_TTL_MS = 30 * 60 * 1000;

export type DevicePlatform = 'android' | 'ios' | 'desktop';
export type PairingRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface PublicPairingRequest {
  requestId: string;
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  ip: string;
  status: PairingRequestStatus;
  createdAt: number;
  expiresAt: number;
}

export interface PublicSession {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  ip: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  online: boolean;
}

interface PairingTokenRecord {
  tokenId: string;
  tokenHash: Buffer;
  expiresAt: number;
  used: boolean;
}

interface PairingRequestRecord extends PublicPairingRequest {
  claimSecretHash: Buffer;
  pendingSessionToken?: string;
}

interface SessionRecord extends Omit<PublicSession, 'online'> {
  tokenHash: Buffer;
  online: boolean;
}

function hashSecret(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function safeTokenMatch(candidate: string, expectedHash: Buffer): boolean {
  if (!candidate) return false;
  const candidateHash = hashSecret(candidate);
  if (candidateHash.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(candidateHash, expectedHash);
}

function generateSecretToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function detectPlatform(userAgent = ''): DevicePlatform {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  return 'desktop';
}

export function isLoopbackIp(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function toPublicRequest(record: PairingRequestRecord): PublicPairingRequest {
  return {
    requestId: record.requestId,
    deviceId: record.deviceId,
    deviceName: record.deviceName,
    platform: record.platform,
    ip: record.ip,
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

function toPublicSession(record: SessionRecord): PublicSession {
  return {
    sessionId: record.sessionId,
    deviceId: record.deviceId,
    deviceName: record.deviceName,
    platform: record.platform,
    ip: record.ip,
    createdAt: record.createdAt,
    lastActiveAt: record.lastActiveAt,
    expiresAt: record.expiresAt,
    online: record.online,
  };
}

export class PairingManager {
  private pairingTokens = new Map<string, PairingTokenRecord>();
  private pairingRequests = new Map<string, PairingRequestRecord>();
  private sessions = new Map<string, SessionRecord>();

  createPairingToken(): { tokenId: string; pairingToken: string; expiresAt: number } {
    this.pruneExpired();

    const tokenId = crypto.randomUUID();
    const pairingToken = generateSecretToken(32);
    const expiresAt = Date.now() + PAIRING_TOKEN_TTL_MS;

    this.pairingTokens.set(tokenId, {
      tokenId,
      tokenHash: hashSecret(pairingToken),
      expiresAt,
      used: false,
    });

    return { tokenId, pairingToken, expiresAt };
  }

  requestPairing(params: {
    token: string;
    deviceName: string;
    userAgent?: string;
    ip: string;
  }): {
    requestId: string;
    deviceId: string;
    claimSecret: string;
    expiresAt: number;
    publicRequest: PublicPairingRequest;
  } | null {
    const now = Date.now();
    this.pruneExpired(now);

    let matchedToken: PairingTokenRecord | null = null;
    for (const record of this.pairingTokens.values()) {
      const isMatch = safeTokenMatch(params.token, record.tokenHash);
      if (isMatch && !record.used && record.expiresAt > now) {
        matchedToken = record;
      }
    }

    if (!matchedToken) {
      return null;
    }

    // Single-use: consume immediately so replay is impossible
    matchedToken.used = true;
    this.pairingTokens.delete(matchedToken.tokenId);

    const requestId = crypto.randomUUID();
    const deviceId = crypto.randomUUID();
    const claimSecret = generateSecretToken(24);
    const sanitizedName = params.deviceName.trim().slice(0, 64) || 'Mobile Device';
    const expiresAt = now + PAIRING_REQUEST_TTL_MS;

    const record: PairingRequestRecord = {
      requestId,
      deviceId,
      deviceName: sanitizedName,
      platform: detectPlatform(params.userAgent),
      ip: params.ip,
      status: 'pending',
      createdAt: now,
      expiresAt,
      claimSecretHash: hashSecret(claimSecret),
    };

    this.pairingRequests.set(requestId, record);

    return {
      requestId,
      deviceId,
      claimSecret,
      expiresAt,
      publicRequest: toPublicRequest(record),
    };
  }

  getPendingRequests(): PublicPairingRequest[] {
    this.pruneExpired();
    const pending: PublicPairingRequest[] = [];
    for (const req of this.pairingRequests.values()) {
      if (req.status === 'pending') {
        pending.push(toPublicRequest(req));
      }
    }
    return pending.sort((a, b) => b.createdAt - a.createdAt);
  }

  approveRequest(requestId: string): {
    publicRequest: PublicPairingRequest;
    session: PublicSession;
    sessionToken: string;
  } | null {
    const now = Date.now();
    this.pruneExpired(now);

    const req = this.pairingRequests.get(requestId);
    if (!req || req.status !== 'pending' || req.expiresAt <= now) {
      return null;
    }

    req.status = 'approved';

    const sessionToken = generateSecretToken(32);
    const sessionId = crypto.randomUUID();
    req.pendingSessionToken = sessionToken;

    const sessionRecord: SessionRecord = {
      sessionId,
      deviceId: req.deviceId,
      deviceName: req.deviceName,
      platform: req.platform,
      ip: req.ip,
      tokenHash: hashSecret(sessionToken),
      createdAt: now,
      lastActiveAt: now,
      expiresAt: now + SESSION_INACTIVITY_TTL_MS,
      online: false,
    };

    this.sessions.set(sessionId, sessionRecord);

    return {
      publicRequest: toPublicRequest(req),
      session: toPublicSession(sessionRecord),
      sessionToken,
    };
  }

  rejectRequest(requestId: string): PublicPairingRequest | null {
    const now = Date.now();
    this.pruneExpired(now);

    const req = this.pairingRequests.get(requestId);
    if (!req || req.status !== 'pending') {
      return null;
    }

    req.status = 'rejected';
    req.pendingSessionToken = undefined;
    return toPublicRequest(req);
  }

  verifyClaimSecret(requestId: string, claimSecret: string): PairingRequestRecord | null {
    const req = this.pairingRequests.get(requestId);
    if (!req) return null;
    if (!safeTokenMatch(claimSecret, req.claimSecretHash)) {
      return null;
    }
    return req;
  }

  claimRequestStatus(
    requestId: string,
    claimSecret: string,
  ): {
    status: PairingRequestStatus;
    deviceId: string;
    sessionToken?: string;
  } | null {
    this.pruneExpired();
    const req = this.verifyClaimSecret(requestId, claimSecret);
    if (!req) return null;

    if (req.status === 'approved' && req.pendingSessionToken) {
      const token = req.pendingSessionToken;
      req.pendingSessionToken = undefined;
      return {
        status: 'approved',
        deviceId: req.deviceId,
        sessionToken: token,
      };
    }

    return {
      status: req.status,
      deviceId: req.deviceId,
    };
  }

  authenticateSession(bearerToken: string): PublicSession | null {
    const now = Date.now();
    this.pruneExpired(now);

    for (const session of this.sessions.values()) {
      if (safeTokenMatch(bearerToken, session.tokenHash)) {
        session.lastActiveAt = now;
        session.expiresAt = now + SESSION_INACTIVITY_TTL_MS;
        return toPublicSession(session);
      }
    }

    return null;
  }

  touchSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const now = Date.now();
    session.lastActiveAt = now;
    session.expiresAt = now + SESSION_INACTIVITY_TTL_MS;
  }

  getSessionById(sessionId: string): PublicSession | null {
    const now = Date.now();
    this.pruneExpired(now);
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.lastActiveAt = now;
    session.expiresAt = now + SESSION_INACTIVITY_TTL_MS;
    return toPublicSession(session);
  }

  setSessionOnline(sessionId: string, online: boolean): PublicSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.online = online;
    session.lastActiveAt = Date.now();
    if (online) {
      session.expiresAt = session.lastActiveAt + SESSION_INACTIVITY_TTL_MS;
    }
    return toPublicSession(session);
  }

  listSessions(): PublicSession[] {
    this.pruneExpired();
    return Array.from(this.sessions.values())
      .map(toPublicSession)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  revokeSession(sessionId: string): PublicSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    this.sessions.delete(sessionId);
    return toPublicSession(session);
  }

  pruneExpired(now = Date.now()): {
    expiredRequests: PublicPairingRequest[];
    expiredSessions: PublicSession[];
  } {
    for (const [tokenId, token] of this.pairingTokens.entries()) {
      if (token.used || token.expiresAt <= now) {
        this.pairingTokens.delete(tokenId);
      }
    }

    const expiredRequests: PublicPairingRequest[] = [];
    for (const [reqId, req] of this.pairingRequests.entries()) {
      if (req.status === 'pending' && req.expiresAt <= now) {
        req.status = 'expired';
        expiredRequests.push(toPublicRequest(req));
      } else if (req.status !== 'pending' && req.expiresAt + 5 * 60 * 1000 <= now) {
        this.pairingRequests.delete(reqId);
      }
    }

    const expiredSessions: PublicSession[] = [];
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.expiresAt <= now) {
        this.sessions.delete(sessionId);
        expiredSessions.push(toPublicSession(session));
      }
    }

    return { expiredRequests, expiredSessions };
  }
}

