import { Laptop, ShieldOff, Smartphone, Wifi, WifiOff } from 'lucide-react';
import { memo } from 'react';
import type { PairedSession } from '../types';
import { StatusBadge } from './StatusBadge';

interface ConnectedDevicesProps {
  sessions: PairedSession[];
  onRevokeSession: (sessionId: string) => void;
  revokingId: string | null;
}

export const ConnectedDevices = memo(function ConnectedDevices({
  sessions,
  onRevokeSession,
  revokingId,
}: ConnectedDevicesProps) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Paired Devices</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Authenticated devices on your LAN
          </p>
        </div>
        <StatusBadge variant="accent">
          {sessions.length} {sessions.length === 1 ? 'device' : 'devices'}
        </StatusBadge>
      </div>

      {sessions.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center">
          <p className="text-xs font-medium text-slate-600">No paired devices yet</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Scan the QR code from your Android browser and approve the request.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {sessions.map((session) => (
            <li
              key={session.sessionId}
              className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
                    {session.platform === 'desktop' ? (
                      <Laptop className="h-4 w-4 text-indigo-300" />
                    ) : (
                      <Smartphone className="h-4 w-4 text-indigo-300" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900">
                      {session.deviceName}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {session.ip} · ID {session.deviceId.slice(0, 8)}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium shrink-0 ${
                    session.online
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-slate-100 border-slate-200 text-slate-600'
                  }`}
                >
                  {session.online ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  {session.online ? 'Online' : 'Idle'}
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2.5">
                <span className="text-[11px] text-slate-500">
                  Paired {new Date(session.createdAt).toLocaleTimeString()}
                </span>
                <button
                  type="button"
                  disabled={revokingId === session.sessionId}
                  onClick={() => onRevokeSession(session.sessionId)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldOff className="h-3 w-3" />
                  <span>{revokingId === session.sessionId ? 'Revoking...' : 'Revoke'}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
