# FastDrop

Lightweight, cross-device file transfer web application built with React, Vite, TypeScript, Tailwind CSS, Node.js, and Fastify.

## Project Structure

```text
FastDrop/
├── apps/
│   ├── server/          # Fastify + TypeScript backend (@fastdrop/server)
│   └── web/             # React + Vite + Tailwind CSS frontend (@fastdrop/web)
├── package.json         # npm workspaces root configuration
├── tsconfig.base.json   # Shared TypeScript compiler settings
└── README.md
```

## Prerequisites

- **Node.js LTS** (tested with `v22.17.0`)
- **npm** (tested with `11.11.0`)
- **Git**

## Installation

Clone the repository and install workspace dependencies from the project root:

```bash
npm install
```

## Development

Run the backend and frontend separately in two terminals:

### 1. Start the Fastify backend

```bash
npm run dev:server
```

- Default URL: `http://localhost:47821`
- Health check: `GET http://localhost:47821/health` (or `/api/health`)

Optional environment variables:

- `PORT` (default: `47821`)
- `HOST` (default: `0.0.0.0`)

### 2. Start the React frontend

```bash
npm run dev:web
```

- Default URL: `http://localhost:5173`
- Proxies `/api/*` requests to `http://localhost:47821/*` during development.

## Other Commands

- **Type check all workspaces:**

  ```bash
  npm run typecheck
  ```

- **Build all workspaces:**

  ```bash
  npm run build
  ```

- **Start compiled desktop server (serves frontend + API on the same origin):**

  ```bash
  npm run build
  npm run start --workspace=@fastdrop/server
  ```

  On startup, the server prints the local URL and any detected IPv4 LAN URLs (e.g. `http://192.168.x.x:47821`).

## Windows Firewall Setup (LAN Access)

To access FastDrop from another device (such as an Android phone on the same Wi-Fi) without exposing it to public networks, allow inbound TCP traffic on port `47821` for the **Private** network profile only:

1. Ensure your Windows Wi-Fi/Ethernet network profile is set to **Private** (Settings → Network & internet → Properties).
2. Open an elevated PowerShell prompt and run:

   ```powershell
   New-NetFirewallRule -DisplayName "FastDrop Local Server" -Direction Inbound -Protocol TCP -LocalPort 47821 -Action Allow -Profile Private
   ```

3. To remove the rule later:

   ```powershell
   Remove-NetFirewallRule -DisplayName "FastDrop Local Server"
   ```

## Local Device Discovery (mDNS / Multicast)

FastDrop optionally advertises and discovers other FastDrop desktop instances on the same local network using **mDNS** (`_fastdrop._tcp.local`, multicast `224.0.0.251`, UDP port `5353`) via `bonjour-service`.

- **QR pairing and Manual IP connection do not require mDNS** and continue working even if multicast is blocked on your router or firewall.
- To disable mDNS explicitly, set `FASTDROP_MDNS=false` before starting the server.
- **Windows Firewall for mDNS**: Windows allows mDNS on **Private** networks by default for built-in DNS/Bonjour services, or you can explicitly allow UDP `5353` on your **Private** profile (never Public):

  ```powershell
  New-NetFirewallRule -DisplayName "FastDrop mDNS Discovery" -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private
  ```

- **Router / Wi-Fi Note**: Some guest Wi-Fi networks enable "AP / Client Isolation", which blocks multicast (`224.0.0.251`) and peer-to-peer LAN traffic. Use a standard private Wi-Fi network for device discovery and transfers.

## Security Model & Local TLS Architecture

### Implemented Controls
- **Authentication & Explicit Approval**: Short-lived single-use QR pairing tokens (`crypto.randomBytes`), explicit desktop device approval, per-transfer explicit incoming-file approval grants (`x-upload-grant`), and timing-safe token verification (`crypto.timingSafeEqual`).
- **Rate Limiting & Limits**: Sliding-window rate limiting on pairing endpoints (`5` requests/min per IP), configurable max file size (`FASTDROP_MAX_FILE_SIZE_BYTES`, default `20 GiB`), and configurable concurrent transfer limit per session (`FASTDROP_MAX_CONCURRENT_TRANSFERS`, default `2`).
- **Integrity & Filesystem Safety**: Streaming SHA-256 calculation and optional `x-file-sha256` verification, filename sanitization, UUID-only download IDs, directory traversal assertions, and `.part` cleanup on abort and startup.
- **Network & WebSocket Isolation**: Requests are restricted to loopback and active non-virtual IPv4 LAN subnets (`FASTDROP_ALLOW_ALL_INTERFACES=true` to override), `/api/info` omits private LAN adapter details for remote callers, and `/ws` enforces same-origin checks plus a 5-second authentication timeout.

### Limitations of Unencrypted HTTP on a Local Network
- Without TLS, traffic over local Wi-Fi (including session bearer headers, transfer metadata, and file payloads) is **not encrypted in transit**.
- An active attacker on the same Wi-Fi network (e.g., via ARP spoofing or a rogue access point) could passively inspect or tamper with unencrypted HTTP/WebSocket traffic.
- On non-localhost HTTP origins, mobile browsers treat the page as an insecure context, restricting browser APIs such as `navigator.clipboard` and WebCrypto (`crypto.subtle`).

### Enabling Local TLS (HTTPS / WSS)
The server and frontend are structured so local TLS can be enabled with zero code changes:
- Fastify reads optional certificate and private key paths from `FASTDROP_TLS_CERT` and `FASTDROP_TLS_KEY` (e.g., generated locally via `mkcert` for your desktop LAN IP).
- When `FASTDROP_TLS_CERT` and `FASTDROP_TLS_KEY` are set, Fastify boots over HTTPS and the frontend automatically upgrades WebSocket connections from `ws://` to `wss://`.

## Performance & Benchmarks

See [BENCHMARKS.md](./BENCHMARKS.md) for measured 100 MB, 1 GB, 5 GB, and 10 GB streaming upload/download speeds, CPU utilization, and idle/active RAM profiles on Windows 11.

## Current Status

- Workspace monorepo (`npm workspaces`) initialized with Git.
- Fastify backend initialized with TypeScript and a `GET /health` endpoint.
- React + Vite + TypeScript + Tailwind CSS frontend initialized with health-status check.
- File transfer functionality is intentionally not implemented yet.

