import { Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalModal } from './components/ApprovalModal';
import { ConnectedDevices } from './components/ConnectedDevices';
import { DesktopShareCard, type DesktopStagingItem } from './components/DesktopShareCard';
import { Header } from './components/Header';
import { IncomingApprovalModal } from './components/IncomingApprovalModal';
import { MobileDownloadsCard } from './components/MobileDownloadsCard';
import {
  MobilePairingCard,
  MobileSessionBanner,
  type MobilePairingPhase,
} from './components/MobilePairingCard';
import { NearbyDevicesCard } from './components/NearbyDevicesCard';
import { QrPairingCard } from './components/QrPairingCard';
import { SettingsModal } from './components/SettingsModal';
import { TransferNotifications } from './components/TransferNotifications';
import { TransfersPanel } from './components/TransfersPanel';
import { UploadDropzone } from './components/UploadDropzone';
import {
  downloadFileWithProgress,
  triggerNativeTicketDownload,
  type DownloadHandle,
} from './downloadManager';
import {
  formatBytes,
  type ClientDownloadTask,
  type ClientUploadTask,
  type ConnectionState,
  type DiscoveredPeer,
  type DiscoveryStatus,
  type HealthInfo,
  type IncomingApprovalRequest,
  type OutboundFile,
  type PairedSession,
  type PairingRequest,
  type ServerInfo,
  type TransferNotification,
  type TransferRecord,
} from './types';
import {
  createUploadTasks,
  DEFAULT_UPLOAD_CONCURRENCY,
  uploadFileWithXhr,
  type UploadRequestHandle,
} from './uploadManager';

const SESSION_STORAGE_KEY = 'fastdrop_mobile_session';

interface StoredMobileSession {
  sessionToken: string;
  deviceId: string;
  deviceName: string;
  desktopName: string;
}

interface ApprovedGrantPayload {
  fileName: string;
  sanitizedName: string;
  fileSizeBytes: number;
  grantToken: string;
}

function getWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function guessMobileDeviceName(): string {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'Android Phone';
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua)) return 'iPad';
  return 'Mobile Browser';
}

function loadStoredSession(): StoredMobileSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredMobileSession;
  } catch {
    return null;
  }
}

export function App() {
  const [connectionState, setConnectionState] = useState<ConnectionState>('checking');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Desktop pairing, sessions, incoming approvals, outbound files & live transfers
  const [pairingToken, setPairingToken] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [pendingRequests, setPendingRequests] = useState<PairingRequest[]>([]);
  const [pendingIncomingApprovals, setPendingIncomingApprovals] = useState<
    IncomingApprovalRequest[]
  >([]);
  const [sessions, setSessions] = useState<PairedSession[]>([]);
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [outboundFiles, setOutboundFiles] = useState<OutboundFile[]>([]);
  const [discoveredPeers, setDiscoveredPeers] = useState<DiscoveredPeer[]>([]);
  const [discoveryStatus, setDiscoveryStatus] = useState<DiscoveryStatus | null>(null);
  const [stagingItems, setStagingItems] = useState<DesktopStagingItem[]>([]);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [incomingBusyId, setIncomingBusyId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<TransferNotification[]>([]);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  // Mobile pairing & session state
  const [pairTokenParam, setPairTokenParam] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('pair');
  });
  const [mobilePhase, setMobilePhase] = useState<MobilePairingPhase>('ready');
  const [mobileError, setMobileError] = useState<string | null>(null);
  const [pendingClaim, setPendingClaim] = useState<{
    requestId: string;
    claimSecret: string;
    deviceName: string;
    desktopName: string;
  } | null>(null);
  const [mobileSession, setMobileSession] = useState<StoredMobileSession | null>(() =>
    loadStoredSession(),
  );
  const [mobileWsConnected, setMobileWsConnected] = useState(false);

  // Upload & download handles
  const [uploadTasks, setUploadTasks] = useState<ClientUploadTask[]>([]);
  const [downloads, setDownloads] = useState<Record<string, ClientDownloadTask>>({});
  const uploadHandlesRef = useRef<Map<string, UploadRequestHandle>>(new Map());
  const stagingXhrsRef = useRef<Map<string, XMLHttpRequest>>(new Map());
  const downloadHandlesRef = useRef<Map<string, DownloadHandle>>(new Map());
  const pendingApprovalBatchesRef = useRef<Map<string, string[]>>(new Map());
  const qrInitializedRef = useRef(false);

  const pushNotification = useCallback(
    (key: string, type: 'completed' | 'failed', fileName: string, message: string) => {
      if (notifiedIdsRef.current.has(key)) return;
      notifiedIdsRef.current.add(key);

      const id = crypto.randomUUID();
      setNotifications((prev) => [{ id, type, fileName, message }, ...prev].slice(0, 4));
      window.setTimeout(() => {
        setNotifications((prev) => prev.filter((n) => n.id !== id));
      }, 5000);
    },
    [],
  );

  useEffect(() => {
    if (pairTokenParam) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [pairTokenParam]);

  const fetchServerStatus = useCallback(async () => {
    setConnectionState('checking');
    try {
      const [healthRes, infoRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/info'),
      ]);

      if (!healthRes.ok) {
        throw new Error(`Health HTTP ${healthRes.status}`);
      }

      const healthData: HealthInfo = await healthRes.json();
      setHealth(healthData);

      if (infoRes.ok) {
        const infoData: ServerInfo = await infoRes.json();
        setServerInfo(infoData);
      }

      setConnectionState('online');
    } catch {
      setHealth(null);
      setConnectionState('offline');
    }
  }, []);

  useEffect(() => {
    void fetchServerStatus();
  }, [fetchServerStatus]);

  const generatePairingToken = useCallback(async () => {
    setQrLoading(true);
    setQrError(null);
    try {
      const res = await fetch('/api/pairing/tokens', { method: 'POST' });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { pairingToken: string; expiresAt: number };
      setPairingToken(data.pairingToken);
      setPairingExpiresAt(data.expiresAt);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Failed to generate QR');
    } finally {
      setQrLoading(false);
    }
  }, []);

  // Desktop mode: auto-generate initial QR token & connect desktop WebSocket
  useEffect(() => {
    if (!serverInfo?.isDesktopHost) return;

    if (!qrInitializedRef.current) {
      qrInitializedRef.current = true;
      void generatePairingToken();
    }

    const ws = new WebSocket(getWsUrl());

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'desktop:subscribe' }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as { type: string; data: unknown };
        if (msg.type === 'desktop:init') {
          const payload = msg.data as {
            pendingRequests: PairingRequest[];
            pendingIncomingApprovals?: IncomingApprovalRequest[];
            sessions: PairedSession[];
            transfers?: TransferRecord[];
            outboundFiles?: OutboundFile[];
            discovery?: {
              peers: DiscoveredPeer[];
              status: DiscoveryStatus;
            };
          };
          setPendingRequests(payload.pendingRequests);
          if (payload.pendingIncomingApprovals) {
            setPendingIncomingApprovals(payload.pendingIncomingApprovals);
          }
          setSessions(payload.sessions);
          if (payload.transfers) {
            setTransfers(payload.transfers);
            for (const tx of payload.transfers) {
              if (tx.status === 'completed' || tx.status === 'failed') {
                notifiedIdsRef.current.add(`${tx.transferId}:${tx.status}`);
              }
            }
          }
          if (payload.outboundFiles) setOutboundFiles(payload.outboundFiles);
          if (payload.discovery) {
            setDiscoveredPeers(payload.discovery.peers);
            setDiscoveryStatus(payload.discovery.status);
          }
        } else if (msg.type === 'pairing:requested') {
          const req = msg.data as PairingRequest;
          setPendingRequests((prev) => [req, ...prev.filter((r) => r.requestId !== req.requestId)]);
          setPairingToken(null);
          setPairingExpiresAt(null);
        } else if (msg.type === 'pairing:updated') {
          const updated = msg.data as PairingRequest;
          setPendingRequests((prev) =>
            prev.filter((r) => r.requestId !== updated.requestId || updated.status === 'pending'),
          );
        } else if (msg.type === 'incoming:requested') {
          const req = msg.data as IncomingApprovalRequest;
          setPendingIncomingApprovals((prev) => [
            req,
            ...prev.filter((r) => r.approvalId !== req.approvalId),
          ]);
        } else if (msg.type === 'incoming:updated') {
          const updated = msg.data as IncomingApprovalRequest;
          setPendingIncomingApprovals((prev) =>
            prev.filter(
              (r) => r.approvalId !== updated.approvalId || updated.status === 'pending',
            ),
          );
        } else if (msg.type === 'sessions:updated') {
          setSessions(msg.data as PairedSession[]);
        } else if (msg.type === 'outbound:updated') {
          setOutboundFiles(msg.data as OutboundFile[]);
        } else if (msg.type === 'discovery:updated') {
          const payload = msg.data as {
            peers: DiscoveredPeer[];
            status: DiscoveryStatus;
          };
          setDiscoveredPeers(payload.peers);
          setDiscoveryStatus(payload.status);
        } else if (msg.type === 'transfer:updated') {
          const updated = msg.data as TransferRecord;
          setTransfers((prev) => {
            const exists = prev.some((t) => t.transferId === updated.transferId);
            if (!exists) return [updated, ...prev];
            return prev.map((t) => (t.transferId === updated.transferId ? updated : t));
          });

          if (updated.status === 'completed') {
            pushNotification(
              `${updated.transferId}:completed`,
              'completed',
              updated.savedFileName ?? updated.fileName,
              `${updated.direction === 'outgoing' ? 'Sent to' : 'Received from'} ${updated.deviceName} (${formatBytes(updated.fileSizeBytes)})`,
            );
          } else if (updated.status === 'failed') {
            pushNotification(
              `${updated.transferId}:failed`,
              'failed',
              updated.fileName,
              updated.error ?? 'Transfer failed',
            );
          }
        }
      } catch {
        // Ignore malformed WS message
      }
    };

    return () => {
      ws.close();
    };
  }, [serverInfo?.isDesktopHost, generatePairingToken, pushNotification]);

  const applyApprovalGrants = useCallback(
    (approvalId: string, grants: ApprovedGrantPayload[]) => {
      const taskIds = pendingApprovalBatchesRef.current.get(approvalId);
      if (!taskIds) return;
      pendingApprovalBatchesRef.current.delete(approvalId);

      setUploadTasks((prev) =>
        prev.map((task) => {
          const batchIdx = taskIds.indexOf(task.id);
          if (batchIdx === -1 || task.status !== 'awaiting_approval') return task;
          const grant = grants[batchIdx];
          if (!grant) {
            return { ...task, status: 'failed', error: 'Missing upload grant' };
          }
          return {
            ...task,
            status: 'queued',
            grantToken: grant.grantToken,
          };
        }),
      );
    },
    [],
  );

  const rejectApprovalBatch = useCallback(
    (approvalId: string, reason: string) => {
      const taskIds = pendingApprovalBatchesRef.current.get(approvalId);
      if (!taskIds) return;
      pendingApprovalBatchesRef.current.delete(approvalId);

      setUploadTasks((prev) =>
        prev.map((task) =>
          taskIds.includes(task.id) && task.status === 'awaiting_approval'
            ? { ...task, status: 'cancelled', completedAt: Date.now(), error: reason }
            : task,
        ),
      );
      pushNotification(`rej-${approvalId}`, 'failed', 'Incoming transfer declined', reason);
    },
    [pushNotification],
  );

  // Mobile: verify restored session against /api/session/me
  useEffect(() => {
    if (!mobileSession) return;
    let active = true;

    fetch('/api/session/me', {
      headers: { Authorization: `Bearer ${mobileSession.sessionToken}` },
    })
      .then((res) => {
        if (!res.ok && active) {
          sessionStorage.removeItem(SESSION_STORAGE_KEY);
          setMobileSession(null);
          setMobilePhase('revoked');
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [mobileSession]);

  // Mobile pending approval WebSocket + fallback polling
  useEffect(() => {
    if (!pendingClaim) return;
    let settled = false;

    const completeApproval = (sessionToken: string, deviceId: string, desktopName: string) => {
      if (settled) return;
      settled = true;
      const nextSession: StoredMobileSession = {
        sessionToken,
        deviceId,
        deviceName: pendingClaim.deviceName,
        desktopName,
      };
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
      setMobileSession(nextSession);
      setPendingClaim(null);
      setPairTokenParam(null);
    };

    const ws = new WebSocket(getWsUrl());
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'pairing:subscribe',
          requestId: pendingClaim.requestId,
          claimSecret: pendingClaim.claimSecret,
        }),
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          data: Record<string, unknown>;
        };
        if (msg.type === 'pairing:approved') {
          completeApproval(
            String(msg.data.sessionToken ?? ''),
            String(msg.data.deviceId ?? ''),
            String(msg.data.desktopName ?? pendingClaim.desktopName),
          );
        } else if (msg.type === 'pairing:rejected') {
          settled = true;
          const reason = msg.data.reason === 'expired' ? 'expired' : 'rejected';
          setPendingClaim(null);
          setMobilePhase(reason);
        }
      } catch {
        // Ignore
      }
    };

    const pollTimer = window.setInterval(async () => {
      if (settled || ws.readyState === WebSocket.OPEN) return;
      try {
        const res = await fetch(`/api/pairing/requests/${pendingClaim.requestId}/status`, {
          headers: { 'x-claim-secret': pendingClaim.claimSecret },
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          status: string;
          deviceId?: string;
          sessionToken?: string;
          desktopName?: string;
        };
        if (data.status === 'approved' && data.sessionToken && data.deviceId) {
          completeApproval(
            data.sessionToken,
            data.deviceId,
            data.desktopName ?? pendingClaim.desktopName,
          );
        } else if (data.status === 'rejected' || data.status === 'expired') {
          settled = true;
          setPendingClaim(null);
          setMobilePhase(data.status);
        }
      } catch {
        // Ignore
      }
    }, 2500);

    return () => {
      ws.close();
      window.clearInterval(pollTimer);
    };
  }, [pendingClaim]);

  // Authenticated mobile live WebSocket
  useEffect(() => {
    if (!mobileSession) {
      setMobileWsConnected(false);
      return;
    }

    const ws = new WebSocket(getWsUrl());

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'session:subscribe',
          sessionToken: mobileSession.sessionToken,
        }),
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as { type: string; data: unknown };
        if (msg.type === 'session:ready') {
          const data = msg.data as { outboundFiles?: OutboundFile[] };
          if (data.outboundFiles) {
            setOutboundFiles(data.outboundFiles);
          }
          setMobileWsConnected(true);
        } else if (msg.type === 'outbound:updated') {
          setOutboundFiles(msg.data as OutboundFile[]);
        } else if (msg.type === 'incoming:approved') {
          const payload = msg.data as {
            approvalId: string;
            grants: ApprovedGrantPayload[];
          };
          applyApprovalGrants(payload.approvalId, payload.grants);
        } else if (msg.type === 'incoming:rejected') {
          const payload = msg.data as { approvalId: string };
          rejectApprovalBatch(payload.approvalId, 'Declined by desktop');
        } else if (msg.type === 'session:ended') {
          sessionStorage.removeItem(SESSION_STORAGE_KEY);
          setMobileSession(null);
          setMobileWsConnected(false);
          setMobilePhase('revoked');
        }
      } catch {
        // Ignore
      }
    };

    ws.onclose = () => {
      setMobileWsConnected(false);
    };

    return () => {
      ws.close();
    };
  }, [mobileSession, applyApprovalGrants, rejectApprovalBatch]);

  const maxConcurrency = serverInfo?.maxConcurrentTransfers ?? DEFAULT_UPLOAD_CONCURRENCY;

  // Upload queue scheduler
  useEffect(() => {
    if (!mobileSession) return;

    const activeCount = uploadTasks.filter((t) => t.status === 'uploading').length;
    if (activeCount >= maxConcurrency) return;

    const slotsAvailable = maxConcurrency - activeCount;
    const queued = uploadTasks
      .filter((t) => t.status === 'queued' && Boolean(t.grantToken))
      .slice(0, slotsAvailable);
    if (queued.length === 0) return;

    for (const task of queued) {
      const startedAt = Date.now();
      setUploadTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: 'uploading', startedAt } : t)),
      );

      const handle = uploadFileWithXhr({
        file: task.file,
        sessionToken: mobileSession.sessionToken,
        grantToken: task.grantToken!,
        onProgress: (bytesSent, progress, speedBytesPerSec) => {
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === task.id ? { ...t, bytesSent, progress, speedBytesPerSec } : t,
            ),
          );
        },
        onComplete: () => {
          uploadHandlesRef.current.delete(task.id);
          const completedAt = Date.now();
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === task.id ? { ...t, status: 'completed', progress: 100, completedAt } : t,
            ),
          );
          pushNotification(
            `${task.id}:completed`,
            'completed',
            task.file.name,
            `Uploaded to ${mobileSession.desktopName} (${formatBytes(task.file.size)})`,
          );
        },
        onError: (message, cancelled) => {
          uploadHandlesRef.current.delete(task.id);
          const completedAt = Date.now();
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    status: cancelled ? 'cancelled' : 'failed',
                    completedAt,
                    error: message,
                  }
                : t,
            ),
          );
          if (!cancelled) {
            pushNotification(`${task.id}:failed`, 'failed', task.file.name, message);
          }
        },
      });

      uploadHandlesRef.current.set(task.id, handle);
    }
  }, [uploadTasks, mobileSession, maxConcurrency, pushNotification]);

  async function handleApproveRequest(requestId: string) {
    setApprovalBusyId(requestId);
    try {
      await fetch(`/api/pairing/requests/${requestId}/approve`, { method: 'POST' });
    } finally {
      setApprovalBusyId(null);
    }
  }

  async function handleRejectRequest(requestId: string) {
    setApprovalBusyId(requestId);
    try {
      await fetch(`/api/pairing/requests/${requestId}/reject`, { method: 'POST' });
    } finally {
      setApprovalBusyId(null);
    }
  }

  async function handleApproveIncoming(approvalId: string) {
    setIncomingBusyId(approvalId);
    try {
      await fetch(`/api/transfers/approvals/${approvalId}/approve`, { method: 'POST' });
    } finally {
      setIncomingBusyId(null);
    }
  }

  async function handleRejectIncoming(approvalId: string) {
    setIncomingBusyId(approvalId);
    try {
      await fetch(`/api/transfers/approvals/${approvalId}/reject`, { method: 'POST' });
    } finally {
      setIncomingBusyId(null);
    }
  }

  const handleRevokeSession = useCallback(async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      await fetch(`/api/sessions/${sessionId}`, { method: 'DELETE' });
    } finally {
      setRevokingId(null);
    }
  }, []);

  const handleDesktopCancelTransfer = useCallback(async (transferId: string) => {
    await fetch(`/api/transfers/${transferId}/cancel`, { method: 'POST' }).catch(() => { });
  }, []);

  const handleManualPeerConnect = useCallback(async (target: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/discovery/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return body.error ?? `Failed (HTTP ${res.status})`;
      }
      return null;
    } catch {
      return 'Could not reach server to probe target.';
    }
  }, []);

  const handleRemoveManualPeer = useCallback(async (instanceId: string) => {
    await fetch(`/api/discovery/manual/${encodeURIComponent(instanceId)}`, {
      method: 'DELETE',
    }).catch(() => { });
  }, []);

  const handleClearDesktopHistory = useCallback(() => {
    setTransfers((prev) =>
      prev.filter((t) => t.status === 'uploading' || t.status === 'downloading'),
    );
  }, []);

  function handleStageDesktopFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const id = crypto.randomUUID();
      setStagingItems((prev) => [
        ...prev,
        { id, fileName: file.name, fileSizeBytes: file.size, progress: 0 },
      ]);

      const xhr = new XMLHttpRequest();
      stagingXhrsRef.current.set(id, xhr);

      xhr.open('POST', '/api/outbound/upload', true);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
      xhr.setRequestHeader('x-file-size', String(file.size));

      xhr.upload.onprogress = (ev) => {
        const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size;
        const pct = total === 0 ? 100 : Math.min(99, Math.floor((ev.loaded / total) * 100));
        setStagingItems((prev) =>
          prev.map((item) => (item.id === id ? { ...item, progress: pct } : item)),
        );
      };

      xhr.onload = () => {
        stagingXhrsRef.current.delete(id);
        if (xhr.status >= 200 && xhr.status < 300) {
          setStagingItems((prev) => prev.filter((item) => item.id !== id));
          return;
        }
        setStagingItems((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, error: `Error HTTP ${xhr.status}` } : item,
          ),
        );
      };

      xhr.onerror = () => {
        stagingXhrsRef.current.delete(id);
        setStagingItems((prev) =>
          prev.map((item) => (item.id === id ? { ...item, error: 'Failed' } : item)),
        );
      };

      xhr.onabort = () => {
        stagingXhrsRef.current.delete(id);
        setStagingItems((prev) => prev.filter((item) => item.id !== id));
      };

      xhr.send(file);
    }
  }

  function handleCancelStaging(id: string) {
    const xhr = stagingXhrsRef.current.get(id);
    if (xhr) {
      xhr.abort();
    } else {
      setStagingItems((prev) => prev.filter((item) => item.id !== id));
    }
  }

  async function handleRemoveSharedFile(fileId: string) {
    await fetch(`/api/outbound/${fileId}`, { method: 'DELETE' });
  }

  function handleDownloadFile(file: OutboundFile) {
    if (!mobileSession) return;
    if (downloadHandlesRef.current.has(file.fileId)) return;

    const startedAt = Date.now();
    setDownloads((prev) => ({
      ...prev,
      [file.fileId]: {
        fileId: file.fileId,
        fileName: file.fileName,
        fileSizeBytes: file.fileSizeBytes,
        bytesReceived: 0,
        progress: 0,
        speedBytesPerSec: 0,
        status: 'downloading',
        startedAt,
      },
    }));

    const handle = downloadFileWithProgress({
      file,
      sessionToken: mobileSession.sessionToken,
      onProgress: (bytesReceived, progress, speedBytesPerSec) => {
        setDownloads((prev) => ({
          ...prev,
          [file.fileId]: {
            ...prev[file.fileId],
            bytesReceived,
            progress,
            speedBytesPerSec,
          },
        }));
      },
      onComplete: () => {
        downloadHandlesRef.current.delete(file.fileId);
        const completedAt = Date.now();
        setDownloads((prev) => ({
          ...prev,
          [file.fileId]: {
            ...prev[file.fileId],
            status: 'completed',
            progress: 100,
            completedAt,
          },
        }));
        pushNotification(
          `dl-${file.fileId}-${completedAt}`,
          'completed',
          file.fileName,
          `Downloaded (${formatBytes(file.fileSizeBytes)})`,
        );
      },
      onError: (message, cancelled) => {
        downloadHandlesRef.current.delete(file.fileId);
        const completedAt = Date.now();
        setDownloads((prev) => ({
          ...prev,
          [file.fileId]: {
            ...prev[file.fileId],
            status: cancelled ? 'cancelled' : 'failed',
            completedAt,
            error: message,
          },
        }));
        if (!cancelled) {
          pushNotification(`dl-${file.fileId}-${completedAt}`, 'failed', file.fileName, message);
        }
      },
    });

    downloadHandlesRef.current.set(file.fileId, handle);
  }

  async function handleNativeDownload(file: OutboundFile) {
    if (!mobileSession) return;
    try {
      await triggerNativeTicketDownload(file, mobileSession.sessionToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      setDownloads((prev) => ({
        ...prev,
        [file.fileId]: {
          fileId: file.fileId,
          fileName: file.fileName,
          fileSizeBytes: file.fileSizeBytes,
          bytesReceived: 0,
          progress: null,
          speedBytesPerSec: 0,
          status: 'failed',
          startedAt: Date.now(),
          completedAt: Date.now(),
          error: msg,
        },
      }));
      pushNotification(`dl-err-${file.fileId}-${Date.now()}`, 'failed', file.fileName, msg);
    }
  }

  function handleDownloadAll() {
    for (const file of outboundFiles) {
      if (downloads[file.fileId]?.status !== 'downloading') {
        handleDownloadFile(file);
      }
    }
  }

  function handleCancelDownload(fileId: string) {
    const handle = downloadHandlesRef.current.get(fileId);
    if (handle) {
      handle.cancel();
      downloadHandlesRef.current.delete(fileId);
    }
  }

  async function handleSubmitMobilePairing(chosenName: string) {
    if (!pairTokenParam) return;
    setMobileError(null);
    try {
      const res = await fetch('/api/pairing/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: pairTokenParam,
          deviceName: chosenName.trim() || guessMobileDeviceName(),
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        requestId?: string;
        claimSecret?: string;
        desktopName?: string;
      };

      if (!res.ok || !body.requestId || !body.claimSecret) {
        setMobileError(body.error ?? 'Pairing token is invalid or expired.');
        return;
      }

      setPendingClaim({
        requestId: body.requestId,
        claimSecret: body.claimSecret,
        deviceName: chosenName.trim() || guessMobileDeviceName(),
        desktopName: body.desktopName ?? serverInfo?.deviceName ?? 'Desktop',
      });
      setMobilePhase('waiting');
    } catch {
      setMobileError('Could not reach desktop server. Check your Wi-Fi connection.');
    }
  }

  async function handleMobileDisconnect() {
    for (const handle of uploadHandlesRef.current.values()) {
      handle.abort();
    }
    uploadHandlesRef.current.clear();

    for (const handle of downloadHandlesRef.current.values()) {
      handle.cancel();
    }
    downloadHandlesRef.current.clear();

    if (mobileSession) {
      await fetch('/api/session/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${mobileSession.sessionToken}` },
      }).catch(() => {});
    }
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    setMobileSession(null);
    setMobileWsConnected(false);
    setMobilePhase('ready');
  }

  async function handleAddFiles(files: FileList | File[]) {
    if (!mobileSession) return;
    const newTasks = createUploadTasks(files);
    if (newTasks.length === 0) return;

    setUploadTasks((prev) => [...prev, ...newTasks]);
    const taskIds = newTasks.map((t) => t.id);

    try {
      const res = await fetch('/api/transfers/request', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mobileSession.sessionToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          files: newTasks.map((t) => ({
            fileName: t.file.name,
            fileSizeBytes: t.file.size,
          })),
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Approval request failed (HTTP ${res.status})`);
      }

      const { approvalId } = (await res.json()) as { approvalId: string };
      pendingApprovalBatchesRef.current.set(approvalId, taskIds);

      // Fallback poll only if WebSocket is disconnected
      const poll = window.setInterval(async () => {
        if (!pendingApprovalBatchesRef.current.has(approvalId)) {
          window.clearInterval(poll);
          return;
        }
        if (mobileWsConnected) {
          return;
        }
        try {
          const stRes = await fetch(`/api/transfers/approvals/${approvalId}/status`, {
            headers: { Authorization: `Bearer ${mobileSession.sessionToken}` },
          });
          if (!stRes.ok) {
            window.clearInterval(poll);
            return;
          }
          const stBody = (await stRes.json()) as {
            status: string;
            grants?: ApprovedGrantPayload[];
          };
          if (stBody.status === 'approved' && stBody.grants) {
            window.clearInterval(poll);
            applyApprovalGrants(approvalId, stBody.grants);
          } else if (stBody.status === 'rejected' || stBody.status === 'expired') {
            window.clearInterval(poll);
            rejectApprovalBatch(
              approvalId,
              stBody.status === 'expired' ? 'Approval timed out' : 'Declined by desktop',
            );
          }
        } catch {
          // Retry next interval
        }
      }, 2000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval request failed';
      setUploadTasks((prev) =>
        prev.map((t) =>
          taskIds.includes(t.id)
            ? { ...t, status: 'failed', completedAt: Date.now(), error: msg }
            : t,
        ),
      );
      pushNotification(`req-err-${Date.now()}`, 'failed', 'Upload request failed', msg);
    }
  }

  function handleCancelTask(taskId: string) {
    const handle = uploadHandlesRef.current.get(taskId);
    if (handle) {
      handle.abort();
      uploadHandlesRef.current.delete(taskId);
      return;
    }
    setUploadTasks((prev) =>
      prev.map((t) =>
        t.id === taskId && (t.status === 'queued' || t.status === 'awaiting_approval')
          ? { ...t, status: 'cancelled', completedAt: Date.now(), error: 'Cancelled before upload' }
          : t,
      ),
    );
  }

  function handleClearFinished() {
    setUploadTasks((prev) =>
      prev.filter(
        (t) =>
          t.status === 'awaiting_approval' || t.status === 'queued' || t.status === 'uploading',
      ),
    );
  }

  const deviceName = serverInfo?.deviceName ?? 'Desktop Host';
  const isDesktopHost = serverInfo?.isDesktopHost ?? false;

  const mobileTransferView: TransferRecord[] = useMemo(() => {
    if (!mobileSession) return transfers;
    const uploadRecords: TransferRecord[] = uploadTasks.map((t) => ({
      transferId: t.id,
      direction: 'incoming',
      fileName: t.file.name,
      fileSizeBytes: t.file.size,
      bytesReceived: t.bytesSent,
      progress: t.progress,
      deviceId: mobileSession.deviceId,
      deviceName: mobileSession.deviceName,
      status:
        t.status === 'queued' || t.status === 'awaiting_approval' ? 'uploading' : t.status,
      speedBytesPerSec: t.speedBytesPerSec,
      startedAt: t.startedAt ?? Date.now(),
      completedAt: t.completedAt,
      error: t.error,
    }));
    const downloadRecords: TransferRecord[] = Object.values(downloads).map((d) => ({
      transferId: `dl-${d.fileId}`,
      direction: 'outgoing',
      fileName: d.fileName,
      fileSizeBytes: d.fileSizeBytes,
      bytesReceived: d.bytesReceived,
      progress: d.progress ?? 0,
      deviceId: mobileSession.deviceId,
      deviceName: mobileSession.desktopName,
      status: d.status,
      speedBytesPerSec: d.speedBytesPerSec,
      startedAt: d.startedAt,
      completedAt: d.completedAt,
      error: d.error,
    }));
    return [...uploadRecords, ...downloadRecords].sort((a, b) => b.startedAt - a.startedAt);
  }, [mobileSession, transfers, uploadTasks, downloads]);

  function handleClearMobileHistory() {
    handleClearFinished();
    setDownloads((prev) => {
      const next: Record<string, ClientDownloadTask> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'downloading') next[k] = v;
      }
      return next;
    });
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        connectionState={connectionState}
        deviceName={deviceName}
        onRefreshStatus={() => void fetchServerStatus()}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
        {!isDesktopHost && !mobileSession ? (
          pairTokenParam || pendingClaim || mobilePhase !== 'ready' ? (
            <MobilePairingCard
              phase={mobilePhase}
              desktopName={deviceName}
              defaultDeviceName={guessMobileDeviceName()}
              error={mobileError}
              onSubmitPairing={(name) => void handleSubmitMobilePairing(name)}
            />
          ) : (
            <section className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-950 text-white">
                <Lock className="h-5 w-5 text-indigo-400" />
              </div>
              <h1 className="mt-4 text-base font-semibold text-slate-900">
                Pairing Required
              </h1>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                Anonymous access is disabled. Open FastDrop on your desktop and scan the QR pairing code to connect this device.
              </p>
            </section>
          )
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-8">
              {mobileSession && (
                <>
                  <MobileSessionBanner
                    deviceName={mobileSession.deviceName}
                    deviceId={mobileSession.deviceId}
                    desktopName={mobileSession.desktopName}
                    wsConnected={mobileWsConnected}
                    onDisconnect={() => void handleMobileDisconnect()}
                  />

                  <MobileDownloadsCard
                    files={outboundFiles}
                    downloads={downloads}
                    onDownload={handleDownloadFile}
                    onNativeDownload={(file) => void handleNativeDownload(file)}
                    onDownloadAll={handleDownloadAll}
                    onCancelDownload={handleCancelDownload}
                  />
                </>
              )}

              {isDesktopHost && (
                <DesktopShareCard
                  sharedFiles={outboundFiles}
                  stagingItems={stagingItems}
                  onStageFiles={handleStageDesktopFiles}
                  onCancelStaging={handleCancelStaging}
                  onRemoveSharedFile={(id) => void handleRemoveSharedFile(id)}
                />
              )}

              <UploadDropzone
                canUpload={Boolean(mobileSession)}
                destinationDir={serverInfo?.destinationDir}
                concurrency={maxConcurrency}
                tasks={uploadTasks}
                onAddFiles={(files) => void handleAddFiles(files)}
                onCancelTask={handleCancelTask}
                onClearFinished={handleClearFinished}
              />

              <TransfersPanel
                transfers={isDesktopHost ? transfers : mobileTransferView}
                canCancel={isDesktopHost}
                onCancelTransfer={handleDesktopCancelTransfer}
                onClearHistory={
                  isDesktopHost ? handleClearDesktopHistory : handleClearMobileHistory
                }
              />
            </div>

            {isDesktopHost && (
              <aside className="space-y-6 lg:col-span-4">
                <QrPairingCard
                  serverInfo={serverInfo}
                  pairingToken={pairingToken}
                  expiresAt={pairingExpiresAt}
                  loading={qrLoading}
                  error={qrError}
                  onGenerateToken={generatePairingToken}
                />
                <ConnectedDevices
                  sessions={sessions}
                  onRevokeSession={handleRevokeSession}
                  revokingId={revokingId}
                />
                <NearbyDevicesCard
                  peers={discoveredPeers}
                  status={discoveryStatus}
                  onManualConnect={handleManualPeerConnect}
                  onRemoveManual={handleRemoveManualPeer}
                />
              </aside>
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200/80 bg-white py-3.5 text-center text-xs text-slate-500">
        FastDrop · Hardened streaming LAN transfer · Zero-RAM buffering
      </footer>

      <TransferNotifications
        notifications={notifications}
        onDismiss={(id) => setNotifications((prev) => prev.filter((n) => n.id !== id))}
      />

      <ApprovalModal
        requests={pendingRequests}
        busyId={approvalBusyId}
        onApprove={(id) => void handleApproveRequest(id)}
        onReject={(id) => void handleRejectRequest(id)}
      />

      <IncomingApprovalModal
        approvals={pendingIncomingApprovals}
        busyId={incomingBusyId}
        onApprove={(id) => void handleApproveIncoming(id)}
        onReject={(id) => void handleRejectIncoming(id)}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        health={health}
        serverInfo={serverInfo}
      />
    </div>
  );
}

export default App;
