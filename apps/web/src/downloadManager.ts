import type { OutboundFile } from './types';

const PROGRESS_THROTTLE_MS = 250;

export interface DownloadHandle {
  cancel: () => void;
}

function saveBlobToBrowser(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export function downloadFileWithProgress(params: {
  file: OutboundFile;
  sessionToken: string;
  onProgress: (bytesReceived: number, progress: number | null, speedBytesPerSec: number) => void;
  onComplete: () => void;
  onError: (message: string, cancelled: boolean) => void;
}): DownloadHandle {
  const controller = new AbortController();
  const startedAt = Date.now();
  let lastEmitAt = startedAt;
  let lastSampleBytes = 0;

  (async () => {
    try {
      const response = await fetch(`/api/outbound/${params.file.fileId}/download`, {
        headers: {
          Authorization: `Bearer ${params.sessionToken}`,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Download failed (HTTP ${response.status})`);
      }

      const contentLengthHeader = response.headers.get('content-length');
      const totalBytes = contentLengthHeader
        ? Number(contentLengthHeader)
        : params.file.fileSizeBytes;

      if (!response.body || typeof response.body.getReader !== 'function') {
        const blob = await response.blob();
        saveBlobToBrowser(blob, params.file.fileName);
        params.onProgress(blob.size, 100, 0);
        params.onComplete();
        return;
      }

      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;

          const now = Date.now();
          const windowMs = now - lastEmitAt;
          if (windowMs >= PROGRESS_THROTTLE_MS) {
            const deltaBytes = received - lastSampleBytes;
            const speed = Math.round(deltaBytes / (windowMs / 1000));
            const progress =
              totalBytes > 0
                ? Math.min(99, Math.floor((received / totalBytes) * 100))
                : null;
            lastEmitAt = now;
            lastSampleBytes = received;
            params.onProgress(received, progress, speed);
          }
        }
      }

      const blob = new Blob(chunks, { type: 'application/octet-stream' });
      saveBlobToBrowser(blob, params.file.fileName);
      params.onProgress(
        received,
        100,
        Math.round(received / Math.max(0.05, (Date.now() - startedAt) / 1000)),
      );
      params.onComplete();
    } catch (err) {
      if (controller.signal.aborted) {
        params.onError('Download cancelled', true);
        return;
      }
      params.onError(err instanceof Error ? err.message : 'Download failed', false);
    }
  })();

  return {
    cancel: () => controller.abort(),
  };
}

export async function triggerNativeTicketDownload(
  file: OutboundFile,
  sessionToken: string,
): Promise<void> {
  const res = await fetch(`/api/outbound/${file.fileId}/ticket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Failed to create download ticket (HTTP ${res.status})`);
  }

  const { ticket } = (await res.json()) as { ticket: string };
  const link = document.createElement('a');
  link.href = `/api/outbound/${file.fileId}/download?ticket=${encodeURIComponent(ticket)}`;
  link.download = file.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
