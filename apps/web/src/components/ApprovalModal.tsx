import { Check, ShieldQuestion, Smartphone, X } from 'lucide-react';
import type { PairingRequest } from '../types';

interface ApprovalModalProps {
  requests: PairingRequest[];
  busyId: string | null;
  onApprove: (requestId: string) => void;
  onReject: (requestId: string) => void;
}

export function ApprovalModal({
  requests,
  busyId,
  onApprove,
  onReject,
}: ApprovalModalProps) {
  if (requests.length === 0) return null;

  const current = requests[0];
  const isBusy = busyId === current.requestId;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pairing-approval-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center gap-2.5 bg-slate-950 px-5 py-4 text-white">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600">
            <ShieldQuestion className="h-4 w-4 text-white" />
          </div>
          <div>
            <h2 id="pairing-approval-title" className="text-sm font-semibold">
              Device Pairing Request
            </h2>
            <p className="text-xs text-slate-400">
              {requests.length > 1
                ? `${requests.length} pending requests`
                : 'Explicit approval required'}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Smartphone className="h-5 w-5 text-indigo-300" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">
                {current.deviceName}
              </p>
              <p className="font-mono text-xs text-slate-500">
                IP: {current.ip} · ID: {current.deviceId.slice(0, 8)}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Allow this device to create an authenticated transfer session with your desktop? Only approve devices you recognize on your Wi-Fi.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onReject(current.requestId)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
          >
            <X className="h-3.5 w-3.5 text-rose-600" />
            <span>Reject</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onApprove(current.requestId)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-500 disabled:opacity-50 transition cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{isBusy ? 'Approving...' : 'Approve Device'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

