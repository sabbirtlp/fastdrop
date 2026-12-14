export type ConnectionState = 'checking' | 'online' | 'offline';
export type DevicePlatform = 'android' | 'ios' | 'desktop';

export interface HealthInfo {
  status: string;
  service: string;
  uptime: number;
  timestamp: string;
}

export interface LanAddress {
  name: string;
  address: string;
}

export interface ServerInfo {
  deviceName: string;
  port: number;
  lanAddresses?: LanAddress[];
  isDesktopHost: boolean;
  tlsEnabled?: boolean;
  maxFileSizeBytes?: number;
  maxConcurrentTransfers?: number;
  destinationDir?: string;
}

export interface IncomingFileItem {
  fileName: string;
  sanitizedName: string;
  fileSizeBytes: number;
}

export interface IncomingApprovalRequest {
  approvalId: string;
  deviceId: string;
  deviceName: string;
  files: IncomingFileItem[];
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  createdAt: number;
  expiresAt: number;
}

export interface PairingRequest {
  requestId: string;
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  ip: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  createdAt: number;
  expiresAt: number;
}

export interface PairedSession {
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

export type TransferStatus = 'uploading' | 'downloading' | 'completed' | 'cancelled' | 'failed';
export type TransferDirection = 'incoming' | 'outgoing';

export interface TransferRecord {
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

export interface OutboundFile {
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  sharedAt: number;
}

export type ClientDownloadStatus = 'downloading' | 'completed' | 'cancelled' | 'failed';

export interface ClientDownloadTask {
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  bytesReceived: number;
  progress: number | null;
  speedBytesPerSec: number;
  status: ClientDownloadStatus;
  startedAt: number;
  completedAt?: number;
  error?: string;
}

export type ClientUploadStatus =
  | 'awaiting_approval'
  | 'queued'
  | 'uploading'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface ClientUploadTask {
  id: string;
  file: File;
  grantToken?: string;
  bytesSent: number;
  progress: number;
  speedBytesPerSec: number;
  status: ClientUploadStatus;
  startedAt?: number;
  completedAt?: number;
  error?: string;
}

export interface TransferNotification {
  id: string;
  type: 'completed' | 'failed';
  fileName: string;
  message: string;
}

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

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return 'Measuring...';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(
  totalBytes: number,
  transferredBytes: number,
  speedBytesPerSec: number,
): string {
  if (speedBytesPerSec <= 0 || totalBytes <= 0 || transferredBytes >= totalBytes) {
    return '--';
  }
  const remainingSec = Math.ceil((totalBytes - transferredBytes) / speedBytesPerSec);
  if (remainingSec < 60) return `${remainingSec}s`;
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

export function formatTime(epochMs?: number): string {
  if (!epochMs) return '--';
  return new Date(epochMs).toLocaleTimeString();
}
