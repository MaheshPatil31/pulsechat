/*
 * Lightweight Socket.IO load test (no external binary required).
 * Usage:
 *   cd server && node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20
 */
const path = require('path');
const { io } = require(
  require.resolve('socket.io-client', {
    paths: [__dirname, path.resolve(__dirname, '../server/node_modules')],
  })
);

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const BASE_URL = getArg('url', 'http://localhost:4000');
const NUM_CLIENTS = Number(getArg('clients', 50));
const MSGS_PER_CLIENT = Number(getArg('messages', 20));
const MODE = getArg('mode', 'mongo'); // 'mongo' | 'ephemeral'

async function api(path, method = 'GET', body, token) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.data;
}

async function main() {
  const runId = Date.now();
  const host = await api('/api/auth/register', 'POST', {
    username: `loadhost_${runId}`,
    email: `loadhost_${runId}@example.com`,
    password: 'password123',
  });

  let roomId;
  if (MODE === 'ephemeral') {
    const { room } = await api(
      '/api/ephemeral',
      'POST',
      { name: `load_eph_${runId}`, ttlMinutes: 3 },
      host.accessToken
    );
    roomId = room._id;
  } else {
    const { room } = await api('/api/rooms', 'POST', { name: `load_${runId}` }, host.accessToken);
    roomId = room._id;
  }

  const users = await Promise.all(
    Array.from({ length: NUM_CLIENTS }, async (_, i) => {
      const u = await api('/api/auth/register', 'POST', {
        username: `load_${runId}_${i}`,
        email: `load_${runId}_${i}@example.com`,
        password: 'password123',
      });
      if (MODE === 'ephemeral') {
        await api(`/api/ephemeral/${roomId}/invite`, 'POST', { targetUserId: u.user.id }, host.accessToken);
      } else {
        await api(`/api/rooms/${roomId}/join`, 'POST', {}, u.accessToken);
      }
      return u;
    })
  );

  const sockets = await Promise.all(
    users.map(
      (u) =>
        new Promise((resolve, reject) => {
          const s = io(BASE_URL, { transports: ['websocket'], auth: { token: u.accessToken } });
          s.on('connect', () => resolve(s));
          s.on('connect_error', reject);
        })
    )
  );

  const latencies = [];
  let acked = 0;
  let errors = 0;
  const start = performance.now();

  const sendEvent = MODE === 'ephemeral' ? 'ephemeral:send' : 'message:send';
  await Promise.all(
    sockets.map(async (s, idx) => {
      for (let m = 0; m < MSGS_PER_CLIENT; m += 1) {
        const t0 = performance.now();
        await new Promise((resolve) => {
          s.emit(
            sendEvent,
            { roomId, content: `load ${idx}-${m}`, clientMsgId: `lt-${runId}-${idx}-${m}` },
            (ack) => {
              if (ack?.ok) {
                acked += 1;
                latencies.push(performance.now() - t0);
              } else {
                errors += 1;
              }
              resolve();
            }
          );
        });
      }
    })
  );

  const elapsedSec = (performance.now() - start) / 1000;
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const avg = latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);

  console.log(`--- Load Test Results (${MODE}) ---`);
  console.log(`Concurrent sockets : ${NUM_CLIENTS}`);
  console.log(`Total sent/acked   : ${acked} (errors/rate-limited: ${errors})`);
  console.log(`Duration           : ${elapsedSec.toFixed(2)} s`);
  console.log(`Throughput         : ${(acked / elapsedSec).toFixed(1)} msg/s`);
  console.log(`Avg ack latency    : ${avg.toFixed(2)} ms`);
  console.log(`P95 ack latency    : ${p95.toFixed(2)} ms`);

  sockets.forEach((s) => s.close());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
