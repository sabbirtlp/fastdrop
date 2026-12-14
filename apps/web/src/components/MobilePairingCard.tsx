import { CheckCircle2, Loader2, ShieldAlert, Smartphone } from 'lucide-react';
import { useState } from 'react';

export type MobilePairingPhase = 'ready' | 'waiting' | 'rejected' | 'expired' | 'revoked';

interface MobilePairingCardProps {
  phase: MobilePairingPhase;
  desktopName: string;
  defaultDeviceName: string;
  error: string | null;
  onSubmitPairing: (deviceName: string) => void;
}

export function MobilePairingCard({
  phase,
  desktopName,
  defaultDeviceName,
  error,
  onSubmitPairing,
}: MobilePairingCardProps) {
  const [deviceName, setDeviceName] = useState(defaultDeviceName);

  return (
    <section className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-950 text-white">
          <Smartphone className="h-5 w-5 text-indigo-400" />
        </div>
        <div>
          <h1 className="text-base font-semibold text-slate-900">Pair with {desktopName}</h1>
          <p className="text-xs text-slate-500">Secure local Wi-Fi pairing</p>
        </div>
      </div>

      {phase === 'ready' && (
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitPairing(deviceName);
          }}
        >
          <div>
            <label
              htmlFor="mobile-device-name"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Your device name
            </label>
            <input
              id="mobile-device-name"
              type="text"
              maxLength={64}
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              placeholder="Android Phone"
            />
          </div>

          {error && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:from-indigo-500 hover:to-violet-500 transition cursor-pointer"
          >
            Request Pairing Approval
          </button>
        </form>
      )}

      {phase === 'waiting' && (
        <div className="mt-6 flex flex-col items-center rounded-xl border border-indigo-200/80 bg-indigo-50/60 p-5 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Waiting for desktop approval...
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Check your screen on <strong>{desktopName}</strong> and click <strong>Approve Device</strong>.
          </p>
        </div>
      )}

      {(phase === 'rejected' || phase === 'expired' || phase === 'revoked') && (
        <div className="mt-6 flex flex-col items-center rounded-xl border border-rose-200 bg-rose-50/70 p-5 text-center">
          <ShieldAlert className="h-7 w-7 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {phase === 'rejected'
              ? 'Pairing request rejected'
              : phase === 'revoked'
                ? 'Session revoked or expired'
                : 'Pairing token expired'}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Generate a new QR code on your desktop and scan it again to connect.
          </p>
        </div>
      )}
    </section>
  );
}

interface MobileSessionBannerProps {
  deviceName: string;
  deviceId: string;
  desktopName: string;
  wsConnected: boolean;
  onDisconnect: () => void;
}

export function MobileSessionBanner({
  deviceName,
  deviceId,
  desktopName,
  wsConnected,
  onDisconnect,
}: MobileSessionBannerProps) {
  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
        <div>
          <p className="text-sm font-semibold text-slate-900">
            Paired with {desktopName}
          </p>
          <p className="text-xs text-slate-600">
            {deviceName} · <span className="font-mono">ID {deviceId.slice(0, 8)}</span> ·{' '}
            {wsConnected ? 'Live WebSocket active' : 'Reconnecting...'}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onDisconnect}
        className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
      >
        Disconnect
      </button>
    </section>
  );
}

