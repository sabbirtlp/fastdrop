import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Inbox,
  X,
} from 'lucide-react';
import { memo } from 'react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  formatTime,
  type TransferRecord,
} from '../types';
import { StatusBadge } from './StatusBadge';

interface TransfersPanelProps {
  transfers: TransferRecord[];
  canCancel?: boolean;
  onCancelTransfer?: (transferId: string) => void;
  onClearHistory?: () => void;
}

export const TransfersPanel = memo(function TransfersPanel({
  transfers,
  canCancel = false,
  onCancelTransfer,
  onClearHistory,
}: TransfersPanelProps) {
  const activeTransfers = transfers.filter(
    (t) => t.status === 'uploading' || t.status === 'downloading',
  );
  const finishedTransfers = transfers.filter(
    (t) => t.status !== 'uploading' && t.status !== 'downloading',
  );
  const receivedFiles = transfers.filter(
    (t) => t.status === 'completed' && t.direction !== 'outgoing',
  );

  return (
    <div className="space-y-4">
      {/* Active Transfers */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">Active Transfers</h2>
          </div>
          <StatusBadge variant="accent">{activeTransfers.length} active</StatusBadge>
        </div>

        {activeTransfers.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No active transfers right now.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {activeTransfers.map((item) => {
              const directionLabel =
                item.direction === 'outgoing' ? 'Outgoing (Desktop → Phone)' : 'Incoming (Phone → Desktop)';
              const eta = formatEta(item.fileSizeBytes, item.bytesReceived, item.speedBytesPerSec);

              return (
                <li
                  key={item.transferId}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {item.direction === 'outgoing' ? (
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-violet-600" />
                      ) : (
                        <ArrowDownLeft className="h-4 w-4 shrink-0 text-indigo-600" />
                      )}
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {item.fileName}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs font-semibold text-indigo-600">
                        {item.progress}%
                      </span>
                      {canCancel && onCancelTransfer && (
                        <button
                          type="button"
                          onClick={() => onCancelTransfer(item.transferId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all duration-200"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>

                  <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-500 sm:grid-cols-3">
                    <div>
                      <span className="text-slate-400">Transferred: </span>
                      <span className="font-mono text-slate-700">
                        {formatBytes(item.bytesReceived)} / {formatBytes(item.fileSizeBytes)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Speed: </span>
                      <span className="font-mono text-slate-700">
                        {formatSpeed(item.speedBytesPerSec)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">ETA: </span>
                      <span className="font-mono text-slate-700">{eta}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Direction: </span>
                      <span className="text-slate-700">{directionLabel}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Status: </span>
                      <span className="capitalize font-medium text-indigo-700">{item.status}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Started: </span>
                      <span className="font-mono text-slate-700">{formatTime(item.startedAt)}</span>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Session Transfer History & Received Files */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-semibold text-slate-900">Session History</h2>
            </div>
            <div className="flex items-center gap-2">
              {finishedTransfers.length > 0 && onClearHistory && (
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <StatusBadge variant="accent">{finishedTransfers.length}</StatusBadge>
            </div>
          </div>

          {finishedTransfers.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No completed transfers in this session.</p>
          ) : (
            <ul className="mt-4 space-y-2.5 max-h-72 overflow-y-auto">
              {finishedTransfers.map((item) => {
                const isOutgoing = item.direction === 'outgoing';
                return (
                  <li
                    key={item.transferId}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.status === 'completed' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        ) : (
                          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                        )}
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {item.savedFileName ?? item.fileName}
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${
                          item.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>

                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <div>
                        Size: <span className="font-mono text-slate-700">{formatBytes(item.fileSizeBytes)}</span>
                      </div>
                      <div>
                        Sent: <span className="font-mono text-slate-700">{formatBytes(item.bytesReceived)}</span> ({item.progress}%)
                      </div>
                      <div>
                        Direction:{' '}
                        <span className="text-slate-700">
                          {isOutgoing ? 'Outgoing' : 'Incoming'} ({item.deviceName})
                        </span>
                      </div>
                      <div>
                        Avg Speed:{' '}
                        <span className="font-mono text-slate-700">
                          {item.speedBytesPerSec > 0 ? `${formatBytes(item.speedBytesPerSec)}/s` : '--'}
                        </span>
                      </div>
                      <div>
                        Start: <span className="font-mono text-slate-700">{formatTime(item.startedAt)}</span>
                      </div>
                      <div>
                        End: <span className="font-mono text-slate-700">{formatTime(item.completedAt)}</span>
                      </div>
                      {item.sha256 && (
                        <div className="col-span-2 truncate">
                          SHA-256:{' '}
                          <span className="font-mono text-slate-700" title={item.sha256}>
                            {item.sha256.slice(0, 16)}…
                          </span>
                        </div>
                      )}
                    </dl>
                    {item.error && item.status !== 'completed' && (
                      <p className="mt-1.5 text-[11px] text-rose-600">{item.error}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Inbox className="h-4 w-4 text-violet-600" />
              <h2 className="text-sm font-semibold text-slate-900">Received Files</h2>
            </div>
            <StatusBadge variant="accent">{receivedFiles.length}</StatusBadge>
          </div>

          {receivedFiles.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No files received yet.</p>
          ) : (
            <ul className="mt-4 space-y-2.5 max-h-72 overflow-y-auto">
              {receivedFiles.map((item) => (
                <li
                  key={item.transferId}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-slate-900">
                      {item.savedFileName ?? item.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      From {item.deviceName} · {formatTime(item.completedAt)}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-600 shrink-0">
                    {formatBytes(item.fileSizeBytes)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
});
