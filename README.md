# PulseChat — Production-Style Real-Time Chat

[![CI](https://github.com/MaheshPatil31/pulsechat/actions/workflows/ci.yml/badge.svg)](https://github.com/MaheshPatil31/pulsechat/actions/workflows/ci.yml)

[**Live site → pulsechat-client-gray.vercel.app**](https://pulsechat-client-gray.vercel.app)

A full-stack real-time chat application built with **Node.js, Express, Socket.IO, MongoDB, Redis, and React (Vite + Tailwind)**, designed for horizontal scalability, idempotent message delivery, and clean separation of concerns.

## Architecture

```mermaid
flowchart LR
  ClientA["React Client A"] -->|WS / HTTP| Nginx["Nginx Load Balancer (ip_hash)"]
  ClientB["React Client B"] -->|WS / HTTP| Nginx
  Nginx --> App1["Node + Socket.IO #1"]
  Nginx --> App2["Node + Socket.IO #2"]
  App1 <-->|Pub/Sub + Presence + RateLimit| Redis[("Redis")]
  App2 <-->|Pub/Sub + Presence + RateLimit| Redis
  App1 --> Mongo[("MongoDB")]
  App2 --> Mongo
```

## Features
- **Auth:** JWT access + rotating refresh tokens (SHA-256 hashed in DB, reuse detection), bcrypt password hashing, protected routes, and Socket.IO handshake JWT verification.
- **Rooms & 1:1 DMs:** Public rooms (create, list, join, leave) and atomic 1:1 DMs using a unique sparse `dmKey`.
- **Private Rooms:** Invite-only rooms with hashed one-time display codes; membership is required before joining the Socket.IO room or reading history.
- **Real-Time Messaging:** Instant delivery with acks, MongoDB persistence, and cursor-based pagination (`_id < cursor`).
- **Redis Hot Cache:** The latest 50 messages per room are cached for 10 minutes to reduce repeated MongoDB reads while keeping MongoDB as the durable source of truth.
- **Presence & Typing:** Redis-backed multi-socket online/offline tracking, `lastSeenAt`, typing indicators, and per-room unread counts.
- **Delivery States:** Sent, delivered (`message:delivered`), and read (`message:read`) receipts.
- **Horizontal Scaling:** `@socket.io/redis-adapter` + Nginx `ip_hash` across 2+ app instances.
- **Reliability:** Reconnect handling, client-generated `clientMsgId` deduplication (unique sparse index), and Redis per-user rate limiting (20 msgs / 10s).

## Quick Start

### 1. Local Development
```bash
cp .env.example .env
# Start MongoDB & Redis locally (or via Docker), then:
cd server && npm install && npm run dev
# In another terminal:
cd client && npm install && npm run dev
```

### 2. Multi-Instance Docker Compose (2 App Instances + Nginx + Mongo + Redis)
```bash
docker compose up --build
```
The load-balanced API + WebSocket endpoint is exposed on `http://localhost:4000`.

### 3. Tests & Lint
```bash
cd server
npm run lint
npm test
```

### 4. Load Test
```bash
cd server

# MongoDB room mode (default) — cleans up all run users, rooms, memberships, and messages automatically
node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode mongo

# Ephemeral Redis room mode
node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode ephemeral

# Enforce performance thresholds and emit machine-readable JSON results
node ../loadtest/loadtest.js \
  --url http://localhost:4000 \
  --clients 50 \
  --messages 20 \
  --mode mongo \
  --max-errors 0 \
  --max-p95 500 \
  --min-throughput 100 \
  --json-out loadtest-mongo.json

# Keep test users, rooms, and messages after the run for local debugging only (never used in CI)
node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode ephemeral --keep-data
```

**Flags:**
- `--url` — Target server URL (default: `http://localhost:4000`)
- `--clients` — Number of concurrent Socket.IO client users to create (default: `50`)
- `--messages` — Messages sent per client (default: `20`)
- `--mode` — `mongo` (MongoDB public room, default) or `ephemeral` (Redis temporary room)
- `--json-out <file>` — Write machine-readable JSON results (`mode`, `errors`, `p95`, `throughput`, `acked`, `elapsed`, `passed`, `violations`)
- `--max-errors <n>` — Fail with a non-zero exit code if message errors exceed `<n>` (optional; disabled by default)
- `--max-p95 <ms>` — Fail with a non-zero exit code if P95 ack latency exceeds `<ms>` ms (optional; disabled by default)
- `--min-throughput <msg/s>` — Fail with a non-zero exit code if throughput falls below `<msg/s>` (optional; disabled by default)
- `--keep-data` — Preserve temporary `loadhost_<runId>` / `load_<runId>_<index>` users, rooms, and messages for **local debugging only** (never passed in CI)

*Cleanup runs automatically in a `finally` block on both success and failure (including threshold violations) and only deletes data created by that run. Temporary load-test users are also filtered out of the Direct Messages user list during normal app use. The per-user message rate limit defaults to `20 msgs / 10s` (`MSG_RATE_LIMIT_MAX` / `MSG_RATE_LIMIT_WINDOW_MS`); set `MSG_RATE_LIMIT_MAX` higher when testing >20 messages per user within 10 seconds.*

### 5. Cleaning Up Old Load-Test Data
If an older load-test run was left behind (for example, from `--keep-data` or an interrupted process), use `scripts/cleanup-load-test-data.js`. It runs in **dry-run mode by default** (printing matching users, rooms, messages, and Redis keys without changing anything) and only deletes data when `--confirm` is passed.

```bash
# Dry run for a specific load-test run ID (no changes made)
node scripts/cleanup-load-test-data.js --run-id 1797333396

# Delete only that specific load-test run
node scripts/cleanup-load-test-data.js --run-id 1797333396 --confirm

# Dry run for all matching load-test users
node scripts/cleanup-load-test-data.js --all-load-test-users

# Delete all matching load-test users and their related rooms, messages, and Redis keys
node scripts/cleanup-load-test-data.js --all-load-test-users --confirm
```

**Safety guarantees:**
- Only targets users whose usernames strictly match `loadhost_<runId>` or `load_<runId>_<clientIndex>` (`--all-load-test-users` requires numeric `<runId>` and `<clientIndex>`). Normal users and lookalike usernames (such as `loader_real`, `loadhost_admin`, or `load_alice_1`) are never touched.
- Requires an explicit scope (`--run-id <runId>` or `--all-load-test-users`) and makes no changes without `--confirm`.
- Removes matching users from surviving room memberships, deletes rooms created by those users and their DM rooms, removes related messages, cleans up related Redis presence/rate-limit/cache/ephemeral keys, and deletes the matched user accounts.

## CI & Automated Load Testing

### Continuous Integration (`.github/workflows/ci.yml`)
Runs on every `push` and `pull_request` targeting `main` or `master` (Node 22, read-only `contents: read` permissions, concurrency group that cancels superseded PR runs):
- **`server` job** (`server/`): restores cached `mongodb-memory-server` binaries (`~/.cache/mongodb-binaries`), runs `npm ci`, `npm run lint`, and `npm test` (using `mongodb-memory-server` and `ioredis-mock`, so no external services are needed).
- **`client` job** (`client/`): runs `npm ci` and `npm run build` with Vite.

### Scheduled & Manual Load Test (`.github/workflows/load-test.yml`)
Runs nightly at `02:00 UTC` via `schedule` and on demand via `workflow_dispatch` (never on `pull_request`). Spins up MongoDB (`mongo:7`) and Redis (`redis:7-alpine`) service containers with health checks, starts the server on port `4000` with CI-only dummy secrets and a CI-only `MSG_RATE_LIMIT_MAX=10000` override (so custom runs with `messages > 20` do not trigger false rate-limit errors while production retains the `20 msgs / 10s` default), waits for `GET /health`, and executes both `--mode mongo` and `--mode ephemeral` **without** `--keep-data`.

**Running manually in GitHub Actions:**
1. Open the **Actions** tab in [MaheshPatil31/pulsechat](https://github.com/MaheshPatil31/pulsechat/actions).
2. Select **Load Test** and click **Run workflow**.
3. Adjust any inputs if needed and start the run.

**Workflow inputs & default thresholds:**
| Input | Default | Description |
|---|---|---|
| `clients` | `50` | Concurrent Socket.IO clients |
| `messages` | `20` | Messages sent per client |
| `max_p95_ms` | `500` | Max allowed P95 ack latency (ms) |
| `min_throughput` | `100` | Min required throughput (msg/s) |
| `max_errors` | `0` | Max allowed message errors |

**Threshold enforcement & artifacts:**
- Both `mongo` and `ephemeral` modes always run even if the first mode fails a threshold; the job exits non-zero at the end if either mode violated any threshold or encountered cleanup errors.
- Automatic cleanup always runs before the script exits (`--keep-data` is never used in CI).
- Load-test logs (`loadtest-mongo.log`, `loadtest-ephemeral.log`), JSON reports (`loadtest-mongo.json`, `loadtest-ephemeral.json`), and `server.log` are uploaded as workflow artifacts on every run (`if: always()`).

#### Load Test Results (50 concurrent sockets, 20 messages each = 1,000 messages)
| Metric | Before Optimizations | After Optimizations | Improvement |
|---|---|---|---|
| **Duration** | 34.90 s | 18.81 s | **-46%** |
| **Throughput** | 28.7 msg/s | 53.2 msg/s | **+85%** |
| **Avg ack latency** | 1,688.38 ms | 880.81 ms | **-48%** |
| **P95 ack latency** | 2,734.14 ms | 1,032.80 ms | **-62%** |
| **Errors / rate-limited** | 0 | 0 | — |

*Optimizations applied:* Redis membership caching (`room:members:<roomId>`), embedding `senderUsername` from the verified JWT instead of `.populate('senderId')` on every send, and fire-and-forget `Room.lastMessageAt` updates.

#### Temporary Redis Rooms vs. MongoDB Rooms (50 concurrent sockets, 20 messages each = 1,000 messages)
| Metric | MongoDB Room (`message:send`) | Temporary Redis Room (`ephemeral:send`) | Difference |
|---|---|---|---|
| **Duration** | 18.90 s | **0.52 s** | **36.3x faster** |
| **Throughput** | 52.9 msg/s | **1,936.4 msg/s** | **36.6x higher** |
| **Avg ack latency** | 892.08 ms | **23.02 ms** | **-97.4%** |
| **P95 ack latency** | 1,152.88 ms | **58.31 ms** | **-94.9%** |
| **Errors / rate-limited** | 0 | 0 | — |

## Deployment

The production deployment uses GitHub, Render, MongoDB Atlas, Upstash Redis, and Vercel:

- **GitHub:** [MaheshPatil31/pulsechat](https://github.com/MaheshPatil31/pulsechat)
- **Render API:** Node.js web service from `server/`
- **Vercel frontend:** Vite static site from `client/`
- **MongoDB:** External MongoDB Atlas database
- **Redis:** Upstash Redis over a TLS `rediss://` connection

### Render API settings

The repository includes [`render.yaml`](render.yaml) for the API, frontend, and Redis resources. If configuring the API manually, use:

```text
Root Directory: server
Build Command: npm ci
Start Command: npm start
Health Check Path: /health
```

Required API environment variables:

```text
NODE_ENV=production
CLIENT_URL=https://pulsechat-client-gray.vercel.app
MONGO_URI=<MongoDB Atlas connection string>
REDIS_URL=<Upstash rediss:// connection string>
JWT_ACCESS_SECRET=<strong secret>
JWT_REFRESH_SECRET=<strong secret>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
```

Keep secret values in Render environment settings; never commit them to the repository. Upstash requires the TCP/TLS URL in `REDIS_URL`, not the REST URL and token.

The Redis message cache is intentionally capped at 50 messages per room with a 10-minute TTL to stay friendly to Upstash's free tier. Cache entries are invalidated when delivery or read receipts change, and the app falls back to MongoDB if Redis is unavailable.

### Vercel frontend settings

Import the GitHub repository into Vercel and configure:

```text
Framework: Vite
Root Directory: client
Build Command: npm run build
Output Directory: dist
```

Add this production environment variable before deploying:

```text
VITE_API_URL=https://pulsechat-api.onrender.com
```

After the Vercel domain is available, set the same URL in Render as `CLIENT_URL`, then redeploy the API so CORS and refresh-cookie authentication work correctly.

## API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/register` | No | Register user, returns user + tokens |
| `POST` | `/api/auth/login` | No | Login, returns user + tokens |
| `POST` | `/api/auth/refresh` | Cookie/Body | Rotate refresh token |
| `POST` | `/api/auth/logout` | Bearer | Revoke current refresh token |
| `GET` | `/api/auth/me` | Bearer | Current user profile |
| `POST` | `/api/rooms` | Bearer | Create public room |
| `GET` | `/api/rooms` | Bearer | List my rooms with `unreadCount` |
| `GET` | `/api/rooms/public` | Bearer | List public rooms |
| `POST` | `/api/rooms/dm` | Bearer | Get or create 1:1 DM (`targetUserId`) |
| `POST` | `/api/rooms/:roomId/join` | Bearer | Join public room |
| `POST` | `/api/rooms/:roomId/leave` | Bearer | Leave public room |
| `DELETE` | `/api/rooms/:roomId` | Bearer | Delete public room and its messages (creator only) |
| `GET` | `/api/rooms/:roomId/messages` | Bearer | Cursor-paginated history (`cursor`, `limit`) |
| `POST` | `/api/rooms/:roomId/messages` | Bearer | Send message via REST |
| `POST` | `/api/ephemeral` | Bearer | Create temporary Redis room (`3`/`5`/`10`m TTL) |
| `DELETE` | `/api/ephemeral/:roomId` | Bearer | Delete temporary Redis room and its messages (creator only) |
| `GET` | `/api/users?q=` | Bearer | Search users for DMs (excludes temporary load-test users) |
| `DELETE` | `/api/users/me` | Bearer | Delete current user account and clean up memberships |

## Socket.IO Events

- **Handshake:** `auth: { token }`
- **Client → Server:** `room:join`, `room:leave`, `message:send` (with `clientMsgId` + ack), `message:delivered`, `message:read`, `typing:start`, `typing:stop`
- **Server → Client:** `message:new`, `message:status`, `typing:update`, `presence:update`

## MongoDB Indexes & Design Tradeoffs

- **`Message { roomId: 1, _id: -1 }`**: Powers cursor-based pagination via an index range scan without in-memory sorting (`skip()` degrades as collections grow).
- **`Message { roomId: 1, clientMsgId: 1 }` (`unique, sparse`)**: Guarantees idempotent sends if a client retries after a network drop.
- **`Room { dmKey: 1 }` (`unique, sparse`)**: Prevents duplicate 1:1 DM rooms under concurrent creation.
- **Scale Tradeoffs:**
  - `Room.members` is embedded for fast reads in DMs and small/medium rooms; at 10k+ members per room, it should move to a separate `RoomMember` collection.
  - `Message.readBy` / `deliveredTo` arrays are ideal for DMs and small groups; in massive channels, a single `lastReadMessageId` watermark per `(roomId, userId)` avoids document bloat.
