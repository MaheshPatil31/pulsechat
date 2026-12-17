# AI Usage Log

This file tracks AI-generated code, user decisions/changes, and bugs encountered during development.

## Step 0: Architecture & Contract
- **Generated:** Proposed `routes -> controllers -> services -> models` folder structure, Mongoose schemas (`User`, `Room`, `Message`) with compound/sparse indexes, and Socket.IO event contract.
- **Decisions:** Approved by user. Flagged scale tradeoffs (`Room.members` embedding limit, `Message.readBy` array growth vs watermark).

## Steps 1–7: Backend, Tests, Frontend, Scaling & Load Test
- **Generated:**
  - Auth (`register`, `login`, `refresh` with rotation & reuse detection, `logout`, `me`, Socket.IO JWT handshake).
  - Rooms (public rooms + atomic `dmKey` 1:1 DMs).
  - Real-time messaging, cursor-based pagination, `clientMsgId` deduplication.
  - Redis-backed presence (`online`/`offline`), typing indicators, unread counts, `delivered`/`read` receipts, and per-user rate limiting.
  - Multi-instance scaling setup (`@socket.io/redis-adapter`, `docker-compose.yml`, `nginx.conf`).
  - React + Vite + Tailwind client (`AuthPage`, `ChatPage`) and Node Socket.IO load test (`loadtest/loadtest.js`).
- **Bugs Caught & Fixed:**
  - Refresh token rotation test failed when `register` and `refresh` ran within the same second because `iat` was identical. Fixed by adding a unique `jti: crypto.randomUUID()` claim to `signRefreshToken` in `server/src/utils/jwt.js`.
  - `mongodb-memory-server` timed out on first Jest run while downloading the MongoDB binary inside `beforeAll`; pre-cached the binary before running the suite.
  - `socket.on('message:send')` was originally registered after `await`s in `io.on('connection')`, causing early events to drop without acks; moved listener registration synchronously to the top of `connection`.
  - `Message` `sparse: true` index replaced with `partialFilterExpression: { clientMsgId: { $type: 'string' } }` and omitted `clientMsgId` when undefined so REST messages without `clientMsgId` never collide.
- **Performance Optimizations (Post Load Test):**
  - Cached room membership in Redis (`room:members:<roomId>` SET with 1h TTL) to avoid querying `Room` on every message send.
  - Embedded `senderUsername` from verified JWT (`socket.data.user.username` / `req.user.username`) instead of `.populate('senderId')` on every send.
  - Made `Room.lastMessageAt` update fire-and-forget so it doesn't block the `message:send` ack.
- **Ephemeral Private Chat (Redis TTL):**
  - Added Redis-backed ephemeral private rooms (`3m`, `5m`, `10m` fixed `EXPIREAT` TTL) in `ephemeral.service.js`, `ephemeral.routes.js`, `sockets/index.js`, and `ChatPage.jsx` with live countdown timer and user invites.
  - Added `ephemeral.test.js` (Jest) and `--mode ephemeral` to `loadtest/loadtest.js`.
