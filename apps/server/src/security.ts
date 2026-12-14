import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { getLanAddresses } from './network.js';
import { isLoopbackIp } from './pairing.js';

interface RateLimitBucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, RateLimitBucket>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      this.buckets.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= this.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    bucket.timestamps.push(now);

    if (this.buckets.size > 1000) {
      for (const [k, b] of this.buckets.entries()) {
        if (b.timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

let cachedSubnets: Array<{ ifaceInt: number; maskInt: number }> = [];
let subnetsCachedAt = 0;
const SUBNET_CACHE_TTL_MS = 5000;

function getTrustedSubnets(now = Date.now()): Array<{ ifaceInt: number; maskInt: number }> {
  if (now - subnetsCachedAt < SUBNET_CACHE_TTL_MS) {
    return cachedSubnets;
  }

  const next: Array<{ ifaceInt: number; maskInt: number }> = [];
  const trustedNames = new Set(getLanAddresses().map((a) => a.name));
  const interfaces = os.networkInterfaces();

  for (const name of trustedNames) {
    const entries = interfaces[name];
    if (!entries) continue;

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.netmask) continue;
      next.push({
        ifaceInt: ipv4ToInt(entry.address),
        maskInt: ipv4ToInt(entry.netmask),
      });
    }
  }

  cachedSubnets = next;
  subnetsCachedAt = now;
  return next;
}

/**
 * Allows requests only from loopback or active non-virtual IPv4 LAN subnets
 * unless FASTDROP_ALLOW_ALL_INTERFACES=true is explicitly set.
 */
export function isTrustedNetworkClient(rawIp: string): boolean {
  if (process.env.FASTDROP_ALLOW_ALL_INTERFACES === 'true') {
    return true;
  }

  if (isLoopbackIp(rawIp)) {
    return true;
  }

  const ip = normalizeIp(rawIp);
  if (!net.isIPv4(ip)) {
    return false;
  }

  const clientInt = ipv4ToInt(ip);
  for (const subnet of getTrustedSubnets()) {
    if ((clientInt & subnet.maskInt) === (subnet.ifaceInt & subnet.maskInt)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates WebSocket Origin headers against the request Host header
 * to mitigate Cross-Site WebSocket Hijacking (CSWSH).
 */
export function isAllowedWsOrigin(originHeader: string | undefined, hostHeader: string | undefined): boolean {
  // Non-browser clients (e.g. CLI/tests) may omit Origin
  if (!originHeader) {
    return true;
  }
  if (!hostHeader) {
    return false;
  }

  try {
    const originUrl = new URL(originHeader);
    return originUrl.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

export interface TlsConfig {
  key: Buffer;
  cert: Buffer;
}

/**
 * Loads optional local TLS certificate and private key when configured.
 * Designed so local HTTPS/WSS can be enabled without architectural changes.
 */
export function loadOptionalTlsConfig(): TlsConfig | null {
  const certPath = process.env.FASTDROP_TLS_CERT?.trim();
  const keyPath = process.env.FASTDROP_TLS_KEY?.trim();

  if (!certPath && !keyPath) {
    return null;
  }

  if (!certPath || !keyPath) {
    throw new Error('Both FASTDROP_TLS_CERT and FASTDROP_TLS_KEY must be set to enable TLS.');
  }

  return {
    cert: fs.readFileSync(certPath),
    key: fs.readFileSync(keyPath),
  };
}
