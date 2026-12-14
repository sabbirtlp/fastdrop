import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  FolderCheck,
  FolderOpen,
  Send,
  UploadCloud,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes, formatEta, formatSpeed, type ClientUploadTask } from '../types';
import { StatusBadge } from './StatusBadge';

interface UploadDropzoneProps {
  canUpload: boolean;
  destinationDir?: string;
  concurrency: number;
  tasks: ClientUploadTask[];
  onAddFiles: (files: FileList | File[]) => void;
  onCancelTask: (taskId: string) => void;
  onClearFinished: () => void;
}

export function UploadDropzone({
  canUpload,
  destinationDir,
  concurrency,
  tasks,
  onAddFiles,
  onCancelTask,
  onClearFinished,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  function openPicker() {
    if (!canUpload) return;
    inputRef.current?.click();
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (!canUpload) return;
    if (event.dataTransfer.files.length > 0) {
      onAddFiles(event.dataTransfer.files);
    }
  }

  const hasFinished = tasks.some(
    (t) => t.status === 'completed' || t.status === 'cancelled' || t.status === 'failed',
  );

  if (!canUpload) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Desktop Receiver</h2>
            <p className="text-xs text-slate-500">
              Incoming files stream directly to disk without buffering in RAM
            </p>
          </div>
          <StatusBadge variant="accent">Ready</StatusBadge>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-5 flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
            <FolderCheck className="h-5 w-5 text-indigo-300" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900">Destination Folder</p>
            <p className="mt-0.5 break-all font-mono text-xs text-slate-600">
              {destinationDir ?? 'Downloads/FastDrop'}
            </p>
            <p className="mt-2 text-[11px] text-slate-500">
              Pair a mobile device using the QR code to stream files directly into this folder.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <button
        type="button"
        onClick={openPicker}
        className="flex w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-4 text-base font-semibold text-white shadow-md shadow-indigo-600/20 transition active:scale-[0.99] hover:from-indigo-500 hover:to-violet-500 md:hidden cursor-pointer"
      >
        <Send className="h-5 w-5" />
        <span>Send Files</span>
      </button>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Send Files</h2>
            <p className="text-xs text-slate-500">
              Streams directly to desktop ({concurrency} simultaneous uploads)
            </p>
          </div>
          <StatusBadge variant="accent">Streaming</StatusBadge>
        </div>

        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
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
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition-all duration-200 ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50/70 scale-[1.005]'
              : 'border-slate-300 bg-slate-50/60 hover:border-indigo-300 hover:bg-slate-50'
          }`}
        >
          <div
            className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${
              isDragging
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                : 'bg-slate-900 text-white'
            }`}
          >
            <UploadCloud className="h-6 w-6" />
          </div>

          <p className="mt-4 text-sm font-medium text-slate-800">
            {isDragging ? 'Release to start uploading' : 'Drag and drop files here'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Large files (&gt;10 GB) stream directly without buffering in RAM
          </p>

          <button
            type="button"
            onClick={openPicker}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 cursor-pointer"
          >
            <FolderOpen className="h-4 w-4 text-indigo-300" />
            <span>Select Files</span>
          </button>
        </div>

        {tasks.length > 0 && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
              <span className="text-xs font-semibold text-slate-700">
                Upload Queue ({tasks.length})
              </span>
              {hasFinished && (
                <button
                  type="button"
                  onClick={onClearFinished}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 transition cursor-pointer"
                >
                  Clear finished
                </button>
              )}
            </div>

            <ul className="mt-2.5 space-y-2.5 max-h-72 overflow-y-auto">
              {tasks.map((task) => {
                const isActive =
                  task.status === 'awaiting_approval' ||
                  task.status === 'uploading' ||
                  task.status === 'queued';
                return (
                  <li
                    key={task.id}
                    className="rounded-xl bg-white p-3 border border-slate-200/80"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {task.status === 'completed' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        ) : task.status === 'failed' || task.status === 'cancelled' ? (
                          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                        ) : (
                          <FileUp className="h-4 w-4 shrink-0 text-indigo-600" />
                        )}
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {task.file.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[11px] text-slate-600">
                          {formatBytes(task.file.size)}
                        </span>
                        {isActive && (
                          <button
                            type="button"
                            onClick={() => onCancelTask(task.id)}
                            aria-label={`Cancel ${task.file.name}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                            <span>Cancel</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          task.status === 'completed'
                            ? 'bg-emerald-500'
                            : task.status === 'failed' || task.status === 'cancelled'
                              ? 'bg-rose-500'
                              : 'bg-gradient-to-r from-indigo-600 to-violet-600'
                        }`}
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px]">
                      <span
                        className={
                          task.status === 'failed' || task.status === 'cancelled'
                            ? 'text-rose-600 font-medium'
                            : task.status === 'completed'
                              ? 'text-emerald-700 font-medium'
                              : 'text-slate-500'
                        }
                      >
                        {task.status === 'awaiting_approval'
                          ? 'Waiting for desktop approval...'
                          : task.status === 'queued'
                            ? 'Queued'
                            : task.status === 'uploading'
                              ? `Uploading · ${task.progress}%`
                              : task.status === 'completed'
                                ? 'Completed'
                                : task.error ?? task.status}
                      </span>

                      {task.status === 'uploading' && (
                        <span className="font-mono text-slate-600">
                          {formatBytes(task.bytesSent)} · {formatSpeed(task.speedBytesPerSec)} · ETA{' '}
                          {formatEta(task.file.size, task.bytesSent, task.speedBytesPerSec)}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
