import type { ClientUploadTask } from './types';

export const DEFAULT_UPLOAD_CONCURRENCY = 2;
const PROGRESS_THROTTLE_MS = 250;

export interface UploadRequestHandle {
  abort: () => void;
}

export function uploadFileWithXhr(params: {
  file: File;
  sessionToken: string;
  grantToken: string;
  onProgress: (bytesSent: number, progress: number, speedBytesPerSec: number) => void;
  onComplete: () => void;
  onError: (message: string, cancelled: boolean) => void;
}): UploadRequestHandle {
  const xhr = new XMLHttpRequest();
  const startedAt = Date.now();
  let lastEmitAt = startedAt;
  let lastSampleBytes = 0;
  let settled = false;

  xhr.open('POST', '/api/transfers/upload', true);
  xhr.setRequestHeader('Authorization', `Bearer ${params.sessionToken}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.setRequestHeader('x-file-name', encodeURIComponent(params.file.name));
  xhr.setRequestHeader('x-file-size', String(params.file.size));
  xhr.setRequestHeader('x-upload-grant', params.grantToken);

  xhr.upload.onprogress = (event) => {
    const now = Date.now();
    const windowMs = now - lastEmitAt;
    if (windowMs < PROGRESS_THROTTLE_MS) {
      return;
    }

    const total = event.lengthComputable && event.total > 0 ? event.total : params.file.size;
    const loaded = event.loaded;
    const progress = total === 0 ? 100 : Math.min(99, Math.floor((loaded / total) * 100));
    const deltaBytes = Math.max(0, loaded - lastSampleBytes);
    const speedBytesPerSec = Math.round(deltaBytes / (windowMs / 1000));

    lastEmitAt = now;
    lastSampleBytes = loaded;
    params.onProgress(loaded, progress, speedBytesPerSec);
  };

  xhr.onload = () => {
    if (settled) return;
    settled = true;

    if (xhr.status >= 200 && xhr.status < 300) {
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      params.onProgress(params.file.size, 100, Math.round(params.file.size / elapsedSec));
      params.onComplete();
      return;
    }

    let message = `Upload failed (HTTP ${xhr.status})`;
    try {
      const parsed = JSON.parse(xhr.responseText) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // Keep status message
    }
    params.onError(message, false);
  };

  xhr.onerror = () => {
    if (settled) return;
    settled = true;
    params.onError('Network error during upload', false);
  };

  xhr.onabort = () => {
    if (settled) return;
    settled = true;
    params.onError('Upload cancelled', true);
  };

  xhr.send(params.file);

  return {
    abort: () => {
      xhr.abort();
    },
  };
}

export function createUploadTasks(files: FileList | File[]): ClientUploadTask[] {
  return Array.from(files).map((file) => ({
    id: crypto.randomUUID(),
    file,
    bytesSent: 0,
    progress: 0,
    speedBytesPerSec: 0,
    status: 'awaiting_approval',
  }));
}
