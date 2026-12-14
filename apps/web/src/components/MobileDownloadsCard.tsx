import { AlertCircle, CheckCircle2, Download, ExternalLink, FileDown, X } from 'lucide-react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  type ClientDownloadTask,
  type OutboundFile,
} from '../types';
import { StatusBadge } from './StatusBadge';

interface MobileDownloadsCardProps {
  files: OutboundFile[];
  downloads: Record<string, ClientDownloadTask>;
  onDownload: (file: OutboundFile) => void;
  onNativeDownload: (file: OutboundFile) => void;
  onDownloadAll: () => void;
  onCancelDownload: (fileId: string) => void;
}

export function MobileDownloadsCard({
  files,
  downloads,
  onDownload,
  onNativeDownload,
  onDownloadAll,
  onCancelDownload,
}: MobileDownloadsCardProps) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <FileDown className="h-4 w-4 text-violet-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Files from Desktop</h2>
            <p className="text-xs text-slate-500">
              Authenticated streaming downloads
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {files.length > 1 && (
            <button
              type="button"
              onClick={onDownloadAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-indigo-300" />
              <span>Download All</span>
            </button>
          )}
          <StatusBadge variant="accent">{files.length} ready</StatusBadge>
        </div>
      </div>

      {files.length === 0 ? (
        <p className="text-xs text-slate-500">
          No files shared by the desktop yet. Select files on your desktop to download them here.
        </p>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2.5">
            {files.map((file) => {
              const task = downloads[file.fileId];
              const isDownloading = task?.status === 'downloading';

              return (
                <li
                  key={file.fileId}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {file.fileName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {formatBytes(file.fileSizeBytes)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDownloading ? (
                        <button
                          type="button"
                          onClick={() => onCancelDownload(file.fileId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onDownload(file)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onNativeDownload(file)}
                            title="Direct browser download (recommended for very large files)"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Direct</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {task && (
                    <div className="mt-3">
                      {task.status === 'downloading' && (
                        <>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all duration-150"
                              style={{ width: `${task.progress ?? 100}%` }}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600">
                            <span>
                              {task.progress !== null
                                ? `${task.progress}% · ${formatBytes(task.bytesReceived)}`
                                : `Downloading · ${formatBytes(task.bytesReceived)}`}
                            </span>
                            <span className="font-mono">
                              {formatSpeed(task.speedBytesPerSec)} · ETA{' '}
                              {formatEta(
                                task.fileSizeBytes,
                                task.bytesReceived,
                                task.speedBytesPerSec,
                              )}
                            </span>
                          </div>
                        </>
                      )}

                      {task.status === 'completed' && (
                        <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Saved ({formatBytes(task.bytesReceived)})</span>
                        </p>
                      )}

                      {(task.status === 'failed' || task.status === 'cancelled') && (
                        <p className="flex items-center gap-1.5 text-[11px] font-medium text-rose-600">
                          <AlertCircle className="h-3.5 w-3.5" />
                          <span>{task.error ?? task.status}</span>
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="text-[11px] text-slate-500">
            Note: Mobile browsers handle multiple downloads differently and may prompt or pause background tabs. Keep this tab open during tracked downloads, or use <strong>Direct</strong> for multi-GB files.
          </p>
        </div>
      )}
    </section>
  );
}

