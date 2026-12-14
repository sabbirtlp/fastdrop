import { Check, Copy, RefreshCw, ShieldAlert, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { memo, useEffect, useState } from 'react';
import type { ServerInfo } from '../types';
import { StatusBadge } from './StatusBadge';

interface QrPairingCardProps {
  serverInfo: ServerInfo | null;
  pairingToken: string | null;
  expiresAt: number | null;
  loading: boolean;
  error: string | null;
  onGenerateToken: () => void;
}

function formatCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const QrPairingCard = memo(function QrPairingCard({
  serverInfo,
  pairingToken,
  expiresAt,
  loading,
  error,
  onGenerateToken,
}: QrPairingCardProps) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const primaryAddress = serverInfo?.lanAddresses?.[0]?.address;
  const port = serverInfo?.port ?? 47821;
  const baseLanUrl = primaryAddress ? `http://${primaryAddress}:${port}` : window.location.origin;
  const pairUrl = pairingToken ? `${baseLanUrl}/?pair=${encodeURIComponent(pairingToken)}` : null;

  useEffect(() => {
    if (!pairingToken || !expiresAt || expiresAt <= Date.now()) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= expiresAt) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairingToken, expiresAt]);

  useEffect(() => {
    let active = true;
    if (!pairUrl) {
      setQrDataUrl(null);
      return;
    }

    QRCode.toDataURL(pairUrl, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [pairUrl]);

  const remainingMs = expiresAt ? expiresAt - now : 0;
  const isExpired = Boolean(expiresAt && remainingMs <= 0);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(baseLanUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">QR Pairing</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Scan from Android on the same Wi-Fi
          </p>
        </div>
        <StatusBadge variant={pairingToken && !isExpired ? 'accent' : 'offline'}>
          {pairingToken && !isExpired
            ? `Expires ${formatCountdown(remainingMs)}`
            : isExpired
              ? 'Expired'
              : 'Ready'}
        </StatusBadge>
      </div>

      <div className="mt-4 flex flex-col items-center rounded-xl border border-slate-200/80 bg-slate-50 p-4">
        {qrDataUrl && !isExpired ? (
          <img
            src={qrDataUrl}
            alt="FastDrop pairing QR code"
            className="h-44 w-44 rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
          />
        ) : (
          <div className="flex h-44 w-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center">
            <ShieldAlert className="h-6 w-6 text-slate-400" />
            <p className="mt-2 text-xs font-medium text-slate-600">
              {loading
                ? 'Generating secure token...'
                : error
                  ? error
                  : 'Pairing QR expired or used'}
            </p>
          </div>
        )}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={onGenerateToken}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{pairingToken && !isExpired ? 'New QR Token' : 'Generate QR'}</span>
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500 text-center">
          Single-use token · requires your approval on desktop
        </p>
      </div>

      <div className="mt-4">
        <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
          <span className="inline-flex items-center gap-1">
            <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
            <span>{primaryAddress ? 'Desktop LAN URL' : 'Server URL'}</span>
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <code className="flex-1 truncate font-mono text-xs text-slate-800">{baseLanUrl}</code>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-slate-800 cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
    </section>
  );
});
