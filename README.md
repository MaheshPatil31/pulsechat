# PulseChat — Production-Style Real-Time Chat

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
- **Real-Time Messaging:** Instant delivery with acks, MongoDB persistence, and cursor-based pagination (`_id < cursor`).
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
node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20
```
*Note: Run with a high/adjusted rate limit or fewer messages per user if testing peak throughput above 20 msgs/10s/user.*

#### Load Test Results (50 concurrent sockets, 20 messages each = 1,000 messages)
| Metric | Before Optimizations | After Optimizations | Improvement |
|---|---|---|---|
| **Duration** | 34.90 s | 18.81 s | **-46%** |
| **Throughput** | 28.7 msg/s | 53.2 msg/s | **+85%** |
| **Avg ack latency** | 1,688.38 ms | 880.81 ms | **-48%** |
| **P95 ack latency** | 2,734.14 ms | 1,032.80 ms | **-62%** |
| **Errors / rate-limited** | 0 | 0 | — |

*Optimizations applied:* Redis membership caching (`room:members:<roomId>`), embedding `senderUsername` from the verified JWT instead of `.populate('senderId')` on every send, and fire-and-forget `Room.lastMessageAt` updates.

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
| `GET` | `/api/rooms/:roomId/messages` | Bearer | Cursor-paginated history (`cursor`, `limit`) |
| `POST` | `/api/rooms/:roomId/messages` | Bearer | Send message via REST |
| `GET` | `/api/users?q=` | Bearer | Search users for DMs |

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
