# FastDrop Performance & Benchmark Report

All benchmarks were executed against the compiled FastDrop server (`node apps/server/dist/index.js`) with streaming SHA-256 integrity verification enabled, `1 MB` bounded `highWaterMark` stream buffers, `stream.pipeline()` on both uploads and downloads, and zero compression.

## Test Environment

- **OS**: Microsoft Windows 11 Pro
- **CPU**: Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz
- **RAM**: 15.89 GB
- **Storage**: SSD (`G:` drive, 96.57 GB free at test start)
- **Node.js**: v22.17.0
- **Transport**: Localhost HTTP/1.1 streaming (`127.0.0.1:47825`) with `POST /api/transfers/upload` and `GET /api/outbound/:fileId/download`

> [!NOTE]
> These measurements reflect local disk + Node.js stream + SHA-256 throughput over loopback. Over real Wi-Fi LAN, end-to-end transfer speeds will be bounded by the Wi-Fi link rate and the mobile device's browser/storage speed.

## Server Memory Profile

- **Idle Server Memory (before transfers)**: `60.7 MB` Working Set (`76.0 MB` Private)
- **Post-Benchmark Idle Memory (after 100 MB, 1 GB, 5 GB, and 10 GB transfers)**: `87.4 MB` Working Set (`108.1 MB` Private)
- **Peak Active Server Memory across all transfers**: `100.1 MB` Working Set

## Measured Transfer Results

| File Size | Upload Time | Upload Speed | Upload Peak RSS | Upload CPU | Download Time | Download Speed | Download Peak RSS | Download CPU | SHA-256 Prefix |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **100 MB** | 1.73 s | 57.8 MB/s | 73.5 MB | 38.8% | 0.75 s | 132.9 MB/s | 71.0 MB | 47.7% | `412f60e4a630` |
| **1 GB** | 8.70 s | 117.8 MB/s | 87.7 MB | 74.6% | 8.11 s | 126.2 MB/s | 93.6 MB | 28.7% | `518c51314475` |
| **5 GB** | 32.58 s | 157.2 MB/s | 98.5 MB | 82.7% | 26.05 s | 196.5 MB/s | 100.1 MB | 33.0% | `b23228f170c6` |
| **10 GB** | 57.30 s | 178.7 MB/s | 91.7 MB | 86.1% | 61.23 s | 167.3 MB/s | 95.3 MB | 25.4% | `dff9c6b91239` |

*CPU percentage is `(server TotalProcessorTime delta / transfer wall-clock time) * 100` (single-process Node.js event loop + libuv I/O).*

## Key Optimizations Verified

1. **Zero Full-File Buffering**: Uploads stream via `stream.pipeline(sourceStream, meter, fs.createWriteStream)` and downloads stream via `reply.hijack()` + `stream.pipeline(fs.createReadStream, meter, reply.raw)`. Peak server RSS remained `<= 100.1 MB` even during a **10 GB** file transfer.
2. **Bounded Buffers & Syscall Efficiency**: `1 MB` (`1024 * 1024`) `highWaterMark` balances memory footprint against Windows SSD syscall overhead without per-chunk disk `fsync()` flushing.
3. **Network & UI Efficiency**:
   - Active LAN subnet lookup is cached for 5 seconds (`security.ts`).
   - Progress updates are throttled to `250 ms` on both client and server.
   - Fallback HTTP polling in `App.tsx` stays inactive while WebSocket is open, idle QR countdown timers stop when no token is active, and dashboard panels are wrapped with `React.memo`.
