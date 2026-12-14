import { Check, FileDown, X } from 'lucide-react';
import { formatBytes, type IncomingApprovalRequest } from '../types';

interface IncomingApprovalModalProps {
  approvals: IncomingApprovalRequest[];
  busyId: string | null;
  onApprove: (approvalId: string) => void;
  onReject: (approvalId: string) => void;
}

export function IncomingApprovalModal({
  approvals,
  busyId,
  onApprove,
  onReject,
}: IncomingApprovalModalProps) {
  if (approvals.length === 0) return null;

  const current = approvals[0];
  const isBusy = busyId === current.approvalId;
  const totalBytes = current.files.reduce((sum, f) => sum + f.fileSizeBytes, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incoming-approval-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 bg-slate-950 px-5 py-4 text-white">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-600">
            <FileDown className="h-4 w-4 text-white" />
          </div>
          <div>
            <h2 id="incoming-approval-title" className="text-sm font-semibold">
              Incoming File Transfer Request
            </h2>
            <p className="text-xs text-slate-400">
              From {current.deviceName} · {current.files.length}{' '}
              {current.files.length === 1 ? 'file' : 'files'} ({formatBytes(totalBytes)})
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3">
          <ul className="max-h-52 overflow-y-auto space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            {current.files.map((file, idx) => (
              <li
                key={`${file.sanitizedName}-${idx}`}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate font-medium text-slate-800">
                  {file.sanitizedName}
                </span>
                <span className="font-mono text-slate-500 shrink-0">
                  {formatBytes(file.fileSizeBytes)}
                </span>
              </li>
            ))}
          </ul>

          <p className="text-xs text-slate-600">
            Accepting allows these files to stream into your FastDrop destination folder.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onReject(current.approvalId)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
          >
            <X className="h-3.5 w-3.5 text-rose-600" />
            <span>Decline</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onApprove(current.approvalId)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-500 disabled:opacity-50 transition cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{isBusy ? 'Accepting...' : 'Accept Files'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
