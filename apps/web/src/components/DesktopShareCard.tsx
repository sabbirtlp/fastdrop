import { FileUp, FolderOpen, Share2, Trash2, UploadCloud, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes, type OutboundFile } from '../types';
import { StatusBadge } from './StatusBadge';

export interface DesktopStagingItem {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  progress: number;
  error?: string;
}

interface DesktopShareCardProps {
  sharedFiles: OutboundFile[];
  stagingItems: DesktopStagingItem[];
  onStageFiles: (files: FileList | File[]) => void;
  onCancelStaging: (id: string) => void;
  onRemoveSharedFile: (fileId: string) => void;
}

export function DesktopShareCard({
  sharedFiles,
  stagingItems,
  onStageFiles,
  onCancelStaging,
  onRemoveSharedFile,
}: DesktopShareCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  function openPicker() {
    inputRef.current?.click();
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <Share2 className="h-4 w-4 text-indigo-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Share Files to Mobile</h2>
            <p className="text-xs text-slate-500">
              Select desktop files for paired devices to download
            </p>
          </div>
        </div>
        <StatusBadge variant="accent">
          {sharedFiles.length} {sharedFiles.length === 1 ? 'file' : 'files'}
        </StatusBadge>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onStageFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files.length > 0) {
            onStageFiles(e.dataTransfer.files);
          }
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-slate-50/60 hover:border-indigo-300 hover:bg-slate-50'
        }`}
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
          <UploadCloud className="h-5 w-5 text-indigo-300" />
        </div>
        <p className="mt-3 text-sm font-medium text-slate-800">
          Drop files here or choose from your computer
        </p>
        <button
          type="button"
          onClick={openPicker}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition cursor-pointer"
        >
          <FolderOpen className="h-4 w-4 text-indigo-300" />
          <span>Select Files to Share</span>
        </button>
      </div>

      {stagingItems.length > 0 && (
        <ul className="mt-4 space-y-2">
          {stagingItems.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-800">{item.fileName}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-slate-500">
                    {item.error ? item.error : `Staging ${item.progress}%`}
                  </span>
                  {!item.error && (
                    <button
                      type="button"
                      onClick={() => onCancelStaging(item.id)}
                      className="text-rose-600 hover:text-rose-700 cursor-pointer"
                      aria-label={`Cancel ${item.fileName}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {!item.error && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-150"
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {sharedFiles.length > 0 && (
        <ul className="mt-4 space-y-2 max-h-60 overflow-y-auto">
          {sharedFiles.map((file) => (
            <li
              key={file.fileId}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileUp className="h-4 w-4 shrink-0 text-indigo-600" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-900">{file.fileName}</p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {formatBytes(file.fileSizeBytes)} · Available to paired devices
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onRemoveSharedFile(file.fileId)}
                aria-label={`Unshare ${file.fileName}`}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 transition cursor-pointer shrink-0"
              >
                <Trash2 className="h-3 w-3" />
                <span>Remove</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

