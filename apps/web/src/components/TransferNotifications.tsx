import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { TransferNotification } from '../types';

interface TransferNotificationsProps {
  notifications: TransferNotification[];
  onDismiss: (id: string) => void;
}

export function TransferNotifications({
  notifications,
  onDismiss,
}: TransferNotificationsProps) {
  if (notifications.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0 pointer-events-none"
    >
      {notifications.map((item) => (
        <div
          key={item.id}
          className={`pointer-events-auto flex items-start gap-3 rounded-2xl border bg-white p-3.5 shadow-lg transition-all ${
            item.type === 'completed'
              ? 'border-emerald-200'
              : 'border-rose-200'
          }`}
        >
          {item.type === 'completed' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600 mt-0.5" />
          )}

          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-slate-900">{item.fileName}</p>
            <p
              className={`mt-0.5 text-[11px] ${
                item.type === 'completed' ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              {item.message}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onDismiss(item.id)}
            aria-label="Dismiss notification"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
