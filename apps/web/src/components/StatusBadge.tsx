import type { ReactNode } from 'react';

interface BadgeProps {
  variant?: 'live' | 'offline' | 'checking' | 'preview' | 'accent';
  children: ReactNode;
}

const VARIANT_CLASSES: Record<NonNullable<BadgeProps['variant']>, string> = {
  live: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
  offline: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
  checking: 'bg-slate-700/60 text-slate-300 border-slate-600',
  preview: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  accent: 'bg-violet-50 text-violet-700 border-violet-200',
};

export function StatusBadge({ variant = 'preview', children }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${VARIANT_CLASSES[variant]}`}
    >
      {children}
    </span>
  );
}

