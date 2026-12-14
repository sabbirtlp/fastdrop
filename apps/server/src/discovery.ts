import crypto from 'node:crypto';
import net from 'node:net';
import Bonjour, { type Browser, type Service } from 'bonjour-service';
import { getLanAddresses } from './network.js';

const FASTDROP_SERVICE_TYPE = 'fastdrop';
const DEFAULT_FASTDROP_PORT = 47821;
const MANUAL_PROBE_TIMEOUT_MS = 2500;

export interface DiscoveredPeer {
  instanceId: string;
  deviceName: string;
  port: number;
  addresses: string[];
  primaryUrl: string;
  source: 'mdns' | 'manual';
  lastSeen: number;
}

export interface DiscoveryStatus {
  enabled: boolean;
  active: boolean;
  instanceId: string;
  adapterCount: number;
  error?: string;
}

interface AdapterHandle {
  key: string;
  bonjour: Bonjour;
  browser: Browser;
  service: Service;
}

function isValidLanIpv4(ip: string): boolean {
  if (net.isIPv4(ip) === false) return false;
  if (ip.startsWith('127.') || ip.startsWith('169.254.') || ip === '0.0.0.0') {
    return false;
  }
  return true;
}

export function isLocalNetworkTarget(host: string): boolean {
  const trimmed = host.trim().toLowerCase();
  if (trimmed === 'localhost' || trimmed.endsWith('.local')) {
    return true;
  }
  if (!net.isIPv4(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('10.') || trimmed.startsWith('192.168.') || trimmed.startsWith('127.')) {
    return true;
  }
  const parts = trimmed.split('.').map(Number);
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

function extractIpv4Addresses(service: Service): string[] {
  const seen = new Set<string>();
  const candidates = [
    ...(Array.isArray(service.addresses) ? service.addresses : []),
    ...(service.referer?.family === 'IPv4' ? [service.referer.address] : []),
  ];

  for (const addr of candidates) {
    if (typeof addr === 'string' && isValidLanIpv4(addr)) {
      seen.add(addr);
    }
  }
  return Array.from(seen);
}

export class DiscoveryManager {
  readonly instanceId = crypto.randomUUID();
  private adapters: AdapterHandle[] = [];
  private mdnsPeers = new Map<string, { peer: DiscoveredPeer; seenByAdapters: Set<string> }>();
  private manualPeers = new Map<string, DiscoveredPeer>();
  private status: DiscoveryStatus = {
    enabled: process.env.FASTDROP_MDNS !== 'false',
    active: false,
    instanceId: this.instanceId,
    adapterCount: 0,
  };
  private onChange?: (peers: DiscoveredPeer[], status: DiscoveryStatus) => void;

  constructor(onChange?: (peers: DiscoveredPeer[], status: DiscoveryStatus) => void) {
    this.onChange = onChange;
  }

  getStatus(): DiscoveryStatus {
    return { ...this.status };
  }

  listPeers(): DiscoveredPeer[] {
    const merged = new Map<string, DiscoveredPeer>();
    for (const entry of this.mdnsPeers.values()) {
      merged.set(entry.peer.instanceId, entry.peer);
    }
    for (const peer of this.manualPeers.values()) {
      if (!merged.has(peer.instanceId)) {
        merged.set(peer.instanceId, peer);
      }
    }
    return Array.from(merged.values()).sort((a, b) => a.deviceName.localeCompare(b.deviceName));
  }

  start(params: { deviceName: string; port: number }): void {
    if (!this.status.enabled) {
      this.status = {
        enabled: false,
        active: false,
        instanceId: this.instanceId,
        adapterCount: 0,
      };
      return;
    }

    const lanAdapters = getLanAddresses();
    const bindTargets =
      lanAdapters.length > 0
        ? lanAdapters.map((a) => ({ key: a.address, iface: a.address }))
        : [{ key: 'default', iface: undefined }];

    for (const target of bindTargets) {
      try {
        const opts = {
          reuseAddr: true,
          ...(target.iface ? { interface: target.iface } : {}),
        };

        const bonjour = new Bonjour(opts as Record<string, unknown>, (err: unknown) => {
          this.status.error = err instanceof Error ? err.message : 'mDNS error';
        });

        const service = bonjour.publish({
          name: `${params.deviceName}-${this.instanceId.slice(0, 6)}`,
          type: FASTDROP_SERVICE_TYPE,
          protocol: 'tcp',
          port: params.port,
          disableIPv6: true,
          txt: {
            instanceId: this.instanceId,
            deviceName: params.deviceName,
            version: '0.1.0',
          },
        });

        const browser = bonjour.find({ type: FASTDROP_SERVICE_TYPE, protocol: 'tcp' });

        browser.on('up', (discovered: Service) => {
          this.handleServiceUp(target.key, discovered, params.port);
        });

        browser.on('down', (removed: Service) => {
          this.handleServiceDown(target.key, removed);
        });

        this.adapters.push({ key: target.key, bonjour, browser, service });
      } catch (err) {
        this.status.error = err instanceof Error ? err.message : 'Failed to initialize mDNS';
      }
    }

    this.status = {
      enabled: true,
      active: this.adapters.length > 0,
      instanceId: this.instanceId,
      adapterCount: this.adapters.length,
      error: this.adapters.length === 0 ? (this.status.error ?? 'No active mDNS adapters') : undefined,
    };
  }

  private resolvePeerKey(service: Service): string {
    const txtId = typeof service.txt?.instanceId === 'string' ? service.txt.instanceId : '';
    if (txtId) return txtId;
    return `${service.host || service.fqdn || service.name}:${service.port}`;
  }

  private handleServiceUp(adapterKey: string, service: Service, ownPort: number): void {
    const txtId = typeof service.txt?.instanceId === 'string' ? service.txt.instanceId : '';
    if (txtId && txtId === this.instanceId) {
      return;
    }

    const addresses = extractIpv4Addresses(service);
    if (addresses.length === 0) {
      return;
    }

    // Secondary self-check if TXT lacked instanceId
    const ownIps = new Set(getLanAddresses().map((a) => a.address));
    if (service.port === ownPort && addresses.every((addr) => ownIps.has(addr))) {
      return;
    }

    const peerKey = this.resolvePeerKey(service);
    const deviceName =
      (typeof service.txt?.deviceName === 'string' && service.txt.deviceName.trim()) ||
      service.name ||
      addresses[0];

    const existing = this.mdnsPeers.get(peerKey);
    const mergedAddresses = existing
      ? Array.from(new Set([...existing.peer.addresses, ...addresses]))
      : addresses;
    const seenByAdapters = existing ? existing.seenByAdapters : new Set<string>();
    seenByAdapters.add(adapterKey);

    const peer: DiscoveredPeer = {
      instanceId: peerKey,
      deviceName,
      port: service.port,
      addresses: mergedAddresses,
      primaryUrl: `http://${mergedAddresses[0]}:${service.port}`,
      source: 'mdns',
      lastSeen: Date.now(),
    };

    this.mdnsPeers.set(peerKey, { peer, seenByAdapters });
    this.emitChange();
  }

  private handleServiceDown(adapterKey: string, service: Service): void {
    const peerKey = this.resolvePeerKey(service);
    const existing = this.mdnsPeers.get(peerKey);
    if (!existing) return;

    existing.seenByAdapters.delete(adapterKey);
    if (existing.seenByAdapters.size === 0) {
      this.mdnsPeers.delete(peerKey);
      this.emitChange();
    }
  }

  async probeManualPeer(rawInput: string): Promise<DiscoveredPeer> {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new Error('Enter a LAN IP address (for example 192.168.1.50).');
    }

    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      throw new Error('Invalid IP address or URL format.');
    }

    const host = parsed.hostname;
    const port = parsed.port ? Number(parsed.port) : DEFAULT_FASTDROP_PORT;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }

    if (!isLocalNetworkTarget(host)) {
      throw new Error('Discovery is restricted to local network addresses only.');
    }

    const baseUrl = `http://${host}:${port}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MANUAL_PROBE_TIMEOUT_MS);

    try {
      const res = await fetch(`${baseUrl}/api/info`, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Device responded with HTTP ${res.status}`);
      }
      const info = (await res.json()) as {
        deviceName?: string;
        port?: number;
        lanAddresses?: Array<{ address: string }>;
      };

      const peerId = `manual-${host}:${port}`;
      const peer: DiscoveredPeer = {
        instanceId: peerId,
        deviceName: info.deviceName?.trim() || host,
        port: info.port ?? port,
        addresses: [host],
        primaryUrl: baseUrl,
        source: 'manual',
        lastSeen: Date.now(),
      };

      this.manualPeers.set(peerId, peer);
      this.emitChange();
      return peer;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Timed out connecting to ${baseUrl}`);
      }
      throw err instanceof Error ? err : new Error(`Could not reach ${baseUrl}`);
    } finally {
      clearTimeout(timer);
    }
  }

  removeManualPeer(instanceId: string): boolean {
    const deleted = this.manualPeers.delete(instanceId);
    if (deleted) {
      this.emitChange();
    }
    return deleted;
  }

  private emitChange(): void {
    this.onChange?.(this.listPeers(), this.getStatus());
  }

  async stop(): Promise<void> {
    const handles = [...this.adapters];
    this.adapters = [];
    this.status.active = false;

    await Promise.all(
      handles.map(
        (handle) =>
          new Promise<void>((resolve) => {
            try {
              handle.browser.stop();
            } catch {
              // Ignore
            }
            const timer = setTimeout(() => {
              try {
                handle.bonjour.destroy();
              } catch {
                // Ignore
              }
              resolve();
            }, 400);
            try {
              handle.bonjour.unpublishAll(() => {
                clearTimeout(timer);
                try {
                  handle.bonjour.destroy(() => resolve());
                } catch {
                  resolve();
                }
              });
            } catch {
              clearTimeout(timer);
              resolve();
            }
          }),
      ),
    );
  }
}
