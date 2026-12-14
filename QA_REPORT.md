# FastDrop Quality Assurance Report

## Environment Tested
- **OS**: Microsoft Windows 11 Pro
- **CPU**: Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz
- **RAM**: 15.89 GB
- **Storage**: SSD (`G:` drive)
- **Node.js / npm**: `v22.17.0` / `11.11.0`

## Bugs Found & Fixed Before Release
1. **Concurrent Duplicate Filename Race (`apps/server/src/uploads.ts`)**: `resolveUniqueDestinationPath()` and `fs.promises.rename()` previously ran without synchronization, allowing two simultaneous uploads with identical filenames to race on Windows. Added `finalizeWithLock()` in `TransferManager` to serialize final path allocation and atomic rename.
2. **Configurable Pairing TTL (`apps/server/src/pairing.ts`)**: Added `FASTDROP_PAIRING_TTL_MS` (default `120000 ms`) so short-lived pairing token expiration can be tested deterministically.

## Automated Test Results (13 / 13 Scenarios Passed)

Executed against the compiled Fastify server (`node apps/server/dist/index.js`) via `qa_suite.mjs`:

| # | Scenario | Result | Verification Details |
| --- | --- | --- | --- |
| 1 | Mobile to desktop upload | **PASS** | 64 KB upload with approval grant returned `201`; SHA-256 matched. |
| 2 | Desktop to mobile download | **PASS** | Authenticated download returned `200`, valid `Content-Disposition`, and matching SHA-256. |
| 3 | Multiple files | **PASS** | 3-file batch requested, approved, and uploaded cleanly (`201`). |
| 4 | Large files | **PASS** | 64 MB QA stream passed SHA-256; see [BENCHMARKS.md](./BENCHMARKS.md) for 100 MB, 1 GB, 5 GB, and 10 GB runs (`<= 100.1 MB` peak server RSS). |
| 5 | Duplicate filenames | **PASS** | Two simultaneous uploads named `dup.txt` saved safely as `dup.txt` and `dup (1).txt`. |
| 6 | Unsupported filename characters | **PASS** | Sanitized `../../evil\secret.txt`, `bad<>:"|?*name.txt... `, `CON.txt`, and `résumé 📄.txt` into `secret.txt`, `bad_______name.txt`, `_CON.txt`, and `résumé 📄.txt`. |
| 7 | Full destination disk | **PASS** | Request exceeding available volume space rejected with `507 Insufficient Storage`. |
| 8 | Cancelled transfer | **PASS** | Desktop `POST /api/transfers/:transferId/cancel` stopped the stream, released the concurrency slot, and deleted `.part`. |
| 9 | Interrupted connection | **PASS** | Abrupt TCP socket destruction mid-upload deleted `.part` and kept the server healthy. |
| 10 | Expired pairing token | **PASS** | Token past `FASTDROP_PAIRING_TTL_MS` rejected with `400`. |
| 11 | Unauthorized upload | **PASS** | Anonymous upload (`401`), upload without `x-upload-grant` (`403`), and revoked session (`401`) blocked. |
| 12 | Multiple simultaneous transfers | **PASS** | `2` simultaneous uploads succeeded (`201`); `3rd` concurrent upload rejected (`429`). |
| 13 | Desktop server restart | **PASS** | Orphaned `.fastdrop-crash.part` deleted on boot, pre-restart session invalidated (`401`), and new pairing/upload succeeded. |

## Build, Security & Performance Checks
- **`npm run typecheck`** and **`npm run build`**: Passed (`0` errors) across `@fastdrop/server` and `@fastdrop/web`.
- **Memory & CPU**: Idle server `60.7 MB` RSS (`76.0 MB` Private); peak active RSS across 100 MB – 10 GB transfers `100.1 MB`. See [BENCHMARKS.md](./BENCHMARKS.md).
- **Disk usage**: Temporary `.part` files are removed on cancellation, failure, interruption, and server startup; outbound `.fastdrop-outbound` staging is cleaned on shutdown.

## Environments Requiring Manual Physical Device Testing
The following external-hardware environments were **not** executed automatically from this Windows workstation and require manual verification on your local network:
- **Android Chrome** (same Wi-Fi network + multi-file download prompt behavior).
- **iPhone Safari** (same Wi-Fi network + direct ticket download behavior for large files).
- **Different Wi-Fi access points** (verifying router L2 routing and whether AP/Client Isolation blocks mDNS or port `47821`).
- **Automated Chrome UI attachment** (skipped earlier because Chrome remote debugging was not enabled on `chrome://inspect/#remote-debugging`).
