import { Laptop, RefreshCw, Settings, Zap } from 'lucide-react';
import type { ConnectionState } from '../types';
import { StatusBadge } from './StatusBadge';

interface HeaderProps {
  connectionState: ConnectionState;
  deviceName: string;
  onRefreshStatus: () => void;
  onOpenSettings: () => void;
}

export function Header({
  connectionState,
  deviceName,
  onRefreshStatus,
  onOpenSettings,
}: HeaderProps) {
  const statusLabel =
    connectionState === 'online'
      ? 'Server Online'
      : connectionState === 'offline'
        ? 'Server Offline'
        : 'Connecting...';

  return (
    <header className="bg-slate-950 text-white border-b border-slate-800/80 sticky top-0 z-30">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-sm shadow-indigo-500/30">
            <Zap className="h-5 w-5 text-white" strokeWidth={2.2} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold tracking-tight text-white">FastDrop</span>
              <span className="hidden sm:inline-flex rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-300">
                LAN
              </span>
            </div>
            <p className="hidden text-xs text-slate-400 sm:block">
              Cross-device local transfer
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="hidden md:flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs text-slate-300">
            <Laptop className="h-3.5 w-3.5 text-indigo-400" />
            <span className="font-medium text-slate-100">{deviceName}</span>
          </div>

          <StatusBadge
            variant={
              connectionState === 'online'
                ? 'live'
                : connectionState === 'offline'
                  ? 'offline'
                  : 'checking'
            }
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connectionState === 'online'
                  ? 'bg-emerald-400 animate-pulse'
                  : connectionState === 'offline'
                    ? 'bg-rose-400'
                    : 'bg-slate-400 animate-pulse'
              }`}
            />
            <span>{statusLabel}</span>
          </StatusBadge>

          <button
            type="button"
            onClick={onRefreshStatus}
            title="Refresh server status"
            aria-label="Refresh server status"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${connectionState === 'checking' ? 'animate-spin' : ''}`}
            />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Open settings"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs font-medium text-slate-200 transition hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <Settings className="h-4 w-4 text-slate-300" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-slate-900 bg-slate-950/90 px-4 py-1.5 text-xs text-slate-400 md:hidden">
        <span className="inline-flex items-center gap-1.5">
          <Laptop className="h-3.5 w-3.5 text-indigo-400" />
          <span>Desktop:</span>
          <strong className="font-medium text-slate-200">{deviceName}</strong>
        </span>
        <span>Same-network mode</span>
      </div>
    </header>
  );
}

