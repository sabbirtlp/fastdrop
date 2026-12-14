import { ExternalLink, Globe, Laptop, Plus, Radio, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import type { DiscoveredPeer, DiscoveryStatus } from '../types';
import { StatusBadge } from './StatusBadge';

interface NearbyDevicesCardProps {
  peers: DiscoveredPeer[];
  status: DiscoveryStatus | null;
  onManualConnect: (target: string) => Promise<string | null>;
  onRemoveManual: (instanceId: string) => void;
}

export const NearbyDevicesCard = memo(function NearbyDevicesCard({
  peers,
  status,
  onManualConnect,
  onRemoveManual,
}: NearbyDevicesCardProps) {
  const [targetInput, setTargetInput] = useState('');
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!targetInput.trim() || probing) return;
    setProbing(true);
    setError(null);
    const errMsg = await onManualConnect(targetInput.trim());
    setProbing(false);
    if (errMsg) {
      setError(errMsg);
    } else {
      setTargetInput('');
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-indigo-600" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Nearby FastDrop Desktops</h2>
            <p className="text-xs text-slate-500">
              Optional local mDNS discovery + manual IP
            </p>
          </div>
        </div>
        <StatusBadge variant={status?.active ? 'accent' : 'offline'}>
          {status?.active
            ? `mDNS (${status.adapterCount})`
            : status?.enabled === false
              ? 'mDNS Off'
              : 'Fallback'}
        </StatusBadge>
      </div>

      {peers.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-center">
          <p className="text-xs font-medium text-slate-600">No other FastDrop instances found</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Start FastDrop on another computer on the same Wi-Fi, or add its LAN IP below.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {peers.map((peer) => (
            <li
              key={peer.instanceId}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <Laptop className="h-4 w-4 text-indigo-300" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-xs font-semibold text-slate-900">
                      {peer.deviceName}
                    </p>
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600">
                      {peer.source}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-slate-500">
                    {peer.addresses.join(', ')}:{peer.port}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <a
                  href={peer.primaryUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 transition"
                >
                  <span>Open</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                {peer.source === 'manual' && (
                  <button
                    type="button"
                    onClick={() => onRemoveManual(peer.instanceId)}
                    aria-label={`Remove ${peer.deviceName}`}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 pt-3.5 border-t border-slate-200/80">
        <label
          htmlFor="manual-ip-input"
          className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 mb-1.5"
        >
          <Globe className="h-3.5 w-3.5 text-indigo-600" />
          <span>Manual LAN IP Fallback</span>
        </label>
        <div className="flex items-center gap-2">
          <input
            id="manual-ip-input"
            type="text"
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
            placeholder="e.g. 192.168.1.50"
            className="flex-1 min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={probing || !targetInput.trim()}
            className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition cursor-pointer shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{probing ? 'Checking...' : 'Connect'}</span>
          </button>
        </div>
        {error && <p className="mt-1.5 text-[11px] text-rose-600">{error}</p>}
      </form>
    </section>
  );
});
