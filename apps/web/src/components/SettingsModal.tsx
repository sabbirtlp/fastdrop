import { Server, ShieldCheck, X } from 'lucide-react';
import { formatBytes, type HealthInfo, type ServerInfo } from '../types';
import { StatusBadge } from './StatusBadge';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  health: HealthInfo | null;
  serverInfo: ServerInfo | null;
}

export function SettingsModal({ open, onClose, health, serverInfo }: SettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between bg-slate-950 px-5 py-4 text-white">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-indigo-400" />
            <h2 id="settings-title" className="text-sm font-semibold">
              FastDrop Settings & Status
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Active Server Info
              </h3>
              <StatusBadge variant="accent">Live</StatusBadge>
            </div>
            <dl className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Desktop Device</dt>
                <dd className="font-mono font-medium text-slate-900">
                  {serverInfo?.deviceName ?? 'Unavailable'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Port</dt>
                <dd className="font-mono text-slate-900">{serverInfo?.port ?? 47821}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Uptime</dt>
                <dd className="font-mono text-slate-900">
                  {health ? `${health.uptime.toFixed(1)}s` : 'Offline'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">LAN Adapters</dt>
                <dd className="font-mono text-slate-900 text-right">
                  {serverInfo?.lanAddresses?.length
                    ? serverInfo.lanAddresses.map((a) => a.address).join(', ')
                    : 'Localhost only'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Transport</dt>
                <dd className="font-mono text-slate-900">
                  {serverInfo?.tlsEnabled ? 'HTTPS / WSS (TLS)' : 'HTTP / WS (LAN)'}
                </dd>
              </div>
              {serverInfo?.maxFileSizeBytes !== undefined && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">Max File Size</dt>
                  <dd className="font-mono text-slate-900">
                    {formatBytes(serverInfo.maxFileSizeBytes)}
                  </dd>
                </div>
              )}
              {serverInfo?.maxConcurrentTransfers !== undefined && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">Max Concurrency</dt>
                  <dd className="font-mono text-slate-900">
                    {serverInfo.maxConcurrentTransfers} simultaneous
                  </dd>
                </div>
              )}
              {serverInfo?.destinationDir && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">Save Folder</dt>
                  <dd className="font-mono text-slate-900 text-right break-all">
                    {serverInfo.destinationDir}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Transfer Preferences
              </h3>
              <StatusBadge variant="preview">Coming Soon</StatusBadge>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 space-y-1.5">
              <div className="flex items-center gap-2 font-medium text-slate-800">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                <span>Planned configuration options</span>
              </div>
              <p className="text-slate-500 leading-relaxed">
                Download folder selection, auto-accept for paired devices, and custom device alias controls will appear here once the transfer engine is implemented.
              </p>
            </div>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

