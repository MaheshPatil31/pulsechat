/*
 * Lightweight Socket.IO load test (no external binary required).
 * Usage:
 *   cd server && node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode mongo
 *   cd server && node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode ephemeral
 *   cd server && node ../loadtest/loadtest.js --url http://localhost:4000 --clients 50 --messages 20 --mode ephemeral --keep-data
 */
const fs = require('fs');
const path = require('path');
const { io } = require(
  require.resolve('socket.io-client', {
    paths: [__dirname, path.resolve(__dirname, '../server/node_modules')],
  })
);

function parseArgs(argv = process.argv.slice(2)) {
  const getArg = (name, fallback) => {
    const flag = `--${name}`;
    const idx = argv.indexOf(flag);
    if (idx !== -1 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
      return argv[idx + 1];
    }
    const prefix = `${flag}=`;
    const eq = argv.find((arg) => arg.startsWith(prefix));
    return eq ? eq.slice(prefix.length) : fallback;
  };

  const hasFlag = (name) => {
    const flag = `--${name}`;
    const prefix = `${flag}=`;
    return argv.includes(flag) || argv.some((arg) => arg.startsWith(prefix));
  };

  const keepDataEq = argv.find((arg) => arg.startsWith('--keep-data='));
  const keepData = keepDataEq
    ? keepDataEq.slice('--keep-data='.length).toLowerCase() !== 'false'
    : argv.includes('--keep-data');

  const baseUrl = getArg('url', 'http://localhost:4000');
  const numClients = Number(getArg('clients', 50));
  const msgsPerClient = Number(getArg('messages', 20));
  const mode = getArg('mode', 'mongo');

  if (mode !== 'mongo' && mode !== 'ephemeral') {
    throw new Error(`Invalid --mode "${mode}". Expected "mongo" or "ephemeral".`);
  }
  if (!Number.isInteger(numClients) || numClients < 1) {
    throw new Error(`Invalid --clients "${numClients}". Expected a positive integer.`);
  }
  if (!Number.isInteger(msgsPerClient) || msgsPerClient < 0) {
    throw new Error(`Invalid --messages "${msgsPerClient}". Expected a non-negative integer.`);
  }

  const parsed = { baseUrl, numClients, msgsPerClient, mode, keepData };

  if (hasFlag('json-out')) {
    const jsonOut = getArg('json-out', '');
    if (!jsonOut || !jsonOut.trim()) {
      throw new Error('Invalid --json-out. Expected a non-empty file path.');
    }
    parsed.jsonOut = jsonOut;
  }

  if (hasFlag('max-errors')) {
    const raw = getArg('max-errors', '');
    const maxErrors = raw === '' ? NaN : Number(raw);
    if (!Number.isInteger(maxErrors) || maxErrors < 0) {
      throw new Error(`Invalid --max-errors "${raw}". Expected a non-negative integer.`);
    }
    parsed.maxErrors = maxErrors;
  }

  if (hasFlag('max-p95')) {
    const raw = getArg('max-p95', '');
    const maxP95 = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(maxP95) || maxP95 < 0) {
      throw new Error(`Invalid --max-p95 "${raw}". Expected a non-negative number.`);
    }
    parsed.maxP95 = maxP95;
  }

  if (hasFlag('min-throughput')) {
    const raw = getArg('min-throughput', '');
    const minThroughput = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(minThroughput) || minThroughput < 0) {
      throw new Error(`Invalid --min-throughput "${raw}". Expected a non-negative number.`);
    }
    parsed.minThroughput = minThroughput;
  }

  return parsed;
}

function evaluateThresholds(result, thresholds = {}) {
  const violations = [];
  const throughput =
    typeof result.throughput === 'number'
      ? result.throughput
      : result.acked / (result.elapsedSec || 1);

  if (thresholds.maxErrors !== undefined && result.errors > thresholds.maxErrors) {
    violations.push(
      `errors (${result.errors}) exceeded --max-errors (${thresholds.maxErrors})`
    );
  }

  if (thresholds.maxP95 !== undefined && result.p95 > thresholds.maxP95) {
    violations.push(
      `p95 latency (${result.p95.toFixed(2)} ms) exceeded --max-p95 (${thresholds.maxP95} ms)`
    );
  }

  if (thresholds.minThroughput !== undefined && throughput < thresholds.minThroughput) {
    violations.push(
      `throughput (${throughput.toFixed(1)} msg/s) was below --min-throughput (${thresholds.minThroughput} msg/s)`
    );
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}

function buildJsonReport(result, evaluation = { passed: true, violations: [] }) {
  const throughput =
    typeof result.throughput === 'number'
      ? result.throughput
      : result.acked / (result.elapsedSec || 1);

  return {
    mode: result.mode,
    errors: result.errors,
    p95: Number(result.p95.toFixed(2)),
    throughput: Number(throughput.toFixed(2)),
    acked: result.acked,
    elapsed: Number(result.elapsedSec.toFixed(3)),
    passed: evaluation.passed,
    violations: evaluation.violations,
  };
}

function writeJsonReport(filePath, report) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return resolved;
}

function createApiClient(baseUrl, fetchImpl = fetch) {
  return async function api(endpoint, method = 'GET', body, token) {
    const res = await fetchImpl(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const err = new Error(data?.error?.message || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = data?.error?.code;
      throw err;
    }
    return data?.data;
  };
}

async function apiWithSessionRefresh(api, session, endpoint, method = 'GET', body) {
  try {
    return await api(endpoint, method, body, session.accessToken);
  } catch (err) {
    if (err.status === 401 && session.refreshToken) {
      const refreshed = await api('/api/auth/refresh', 'POST', {
        refreshToken: session.refreshToken,
      });
      session.accessToken = refreshed.accessToken;
      session.refreshToken = refreshed.refreshToken;
      return api(endpoint, method, body, session.accessToken);
    }
    throw err;
  }
}

async function closeSockets(sockets) {
  await Promise.all(
    sockets.map(
      (s) =>
        new Promise((resolve) => {
          if (!s) return resolve();
          if (!s.connected) {
            s.close();
            return resolve();
          }
          const timer = setTimeout(resolve, 1000);
          s.once('disconnect', () => {
            clearTimeout(timer);
            resolve();
          });
          s.close();
        })
    )
  );
}

async function cleanupRun({
  baseUrl,
  mode,
  runId,
  host,
  roomId,
  createdUsers,
  fetchImpl = fetch,
  logger = console,
}) {
  const api = createApiClient(baseUrl, fetchImpl);
  const errors = [];
  let roomDeleted = false;
  let usersDeleted = 0;

  if (roomId && host?.accessToken) {
    const roomEndpoint = mode === 'ephemeral' ? `/api/ephemeral/${roomId}` : `/api/rooms/${roomId}`;
    try {
      await apiWithSessionRefresh(api, host, roomEndpoint, 'DELETE');
      roomDeleted = true;
    } catch (err) {
      if (err.status === 404) {
        roomDeleted = true;
      } else {
        errors.push(`Failed to delete ${mode} room ${roomId}: ${err.message}`);
      }
    }
  }

  // Delete client users first, then the host user, in bounded batches.
  const orderedUsers = [
    ...createdUsers.filter((u) => u && u !== host),
    ...(host ? [host] : []),
  ];
  const BATCH_SIZE = 10;

  for (let i = 0; i < orderedUsers.length; i += BATCH_SIZE) {
    const batch = orderedUsers.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(async (session) => {
        try {
          await apiWithSessionRefresh(api, session, '/api/users/me', 'DELETE');
          usersDeleted += 1;
        } catch (err) {
          if (err.status === 404) {
            usersDeleted += 1;
            return;
          }
          throw err;
        }
      })
    );

    results.forEach((result, idx) => {
      if (result.status === 'rejected') {
        const username = batch[idx]?.user?.username || 'unknown';
        errors.push(`Failed to delete user ${username}: ${result.reason?.message || result.reason}`);
      }
    });
  }

  logger.log(
    `Cleanup (${mode}, runId=${runId}): room=${roomId ? (roomDeleted ? 'deleted' : 'failed') : 'none'}, users=${usersDeleted}/${orderedUsers.length}`
  );
  if (errors.length > 0) {
    errors.forEach((msg) => logger.error(`Cleanup error: ${msg}`));
  }

  return {
    skipped: false,
    roomDeleted,
    usersDeleted,
    usersTotal: orderedUsers.length,
    errors,
  };
}

async function runLoadTest({
  baseUrl = 'http://localhost:4000',
  numClients = 50,
  msgsPerClient = 20,
  mode = 'mongo',
  keepData = false,
  runId = Date.now(),
  fetchImpl = fetch,
  socketFactory = io,
  logger = console,
} = {}) {
  const api = createApiClient(baseUrl, fetchImpl);
  const createdUsers = [];
  const sockets = [];
  let host = null;
  let roomId = null;
  let cleanupSummary = null;
  let runError = null;

  try {
    host = await api('/api/auth/register', 'POST', {
      username: `loadhost_${runId}`,
      email: `loadhost_${runId}@example.com`,
      password: 'password123',
    });
    createdUsers.push(host);

    if (mode === 'ephemeral') {
      const { room } = await api(
        '/api/ephemeral',
        'POST',
        { name: `load_eph_${runId}`, ttlMinutes: 3 },
        host.accessToken
      );
      roomId = room._id;
    } else {
      const { room } = await api(
        '/api/rooms',
        'POST',
        { name: `load_${runId}`, type: 'public' },
        host.accessToken
      );
      roomId = room._id;
    }

    // Use allSettled so any in-flight registrations finish and are tracked for cleanup before throwing.
    const userResults = await Promise.allSettled(
      Array.from({ length: numClients }, async (_, i) => {
        const u = await api('/api/auth/register', 'POST', {
          username: `load_${runId}_${i}`,
          email: `load_${runId}_${i}@example.com`,
          password: 'password123',
        });
        createdUsers.push(u);

        if (mode === 'ephemeral') {
          await api(
            `/api/ephemeral/${roomId}/invite`,
            'POST',
            { targetUserId: u.user.id },
            host.accessToken
          );
        } else {
          await api(`/api/rooms/${roomId}/join`, 'POST', {}, u.accessToken);
        }
        return u;
      })
    );

    const firstUserFailure = userResults.find((r) => r.status === 'rejected');
    if (firstUserFailure) {
      throw firstUserFailure.reason;
    }
    const users = userResults.map((r) => r.value);

    const socketResults = await Promise.allSettled(
      users.map(
        (u) =>
          new Promise((resolve, reject) => {
            const s = socketFactory(baseUrl, {
              transports: ['websocket'],
              auth: { token: u.accessToken },
            });
            sockets.push(s);
            s.once('connect', () => resolve(s));
            s.once('connect_error', reject);
          })
      )
    );

    const firstSocketFailure = socketResults.find((r) => r.status === 'rejected');
    if (firstSocketFailure) {
      throw firstSocketFailure.reason;
    }
    const connectedSockets = socketResults.map((r) => r.value);

    const latencies = [];
    let acked = 0;
    let errors = 0;
    const start = performance.now();

    const sendEvent = mode === 'ephemeral' ? 'ephemeral:send' : 'message:send';
    await Promise.all(
      connectedSockets.map(async (s, idx) => {
        for (let m = 0; m < msgsPerClient; m += 1) {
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
    const throughput = acked / (elapsedSec || 1);
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
    const avg = latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);

    logger.log(`--- Load Test Results (${mode}) ---`);
    logger.log(`Concurrent sockets : ${numClients}`);
    logger.log(`Total sent/acked   : ${acked} (errors/rate-limited: ${errors})`);
    logger.log(`Duration           : ${elapsedSec.toFixed(2)} s`);
    logger.log(`Throughput         : ${throughput.toFixed(1)} msg/s`);
    logger.log(`Avg ack latency    : ${avg.toFixed(2)} ms`);
    logger.log(`P95 ack latency    : ${p95.toFixed(2)} ms`);

    return {
      runId,
      mode,
      roomId,
      acked,
      errors,
      elapsedSec,
      throughput,
      avg,
      p95,
      createdUserIds: createdUsers.map((u) => u.user.id),
      get cleanup() {
        return cleanupSummary;
      },
    };
  } catch (err) {
    runError = err;
    throw err;
  } finally {
    await closeSockets(sockets);

    if (keepData) {
      cleanupSummary = {
        skipped: true,
        roomDeleted: false,
        usersDeleted: 0,
        usersTotal: createdUsers.length,
        errors: [],
      };
      logger.log(
        `Skipping cleanup (--keep-data enabled, runId=${runId}): preserved room=${roomId || 'none'} and ${createdUsers.length} users.`
      );
    } else if (createdUsers.length > 0 || roomId) {
      try {
        cleanupSummary = await cleanupRun({
          baseUrl,
          mode,
          runId,
          host,
          roomId,
          createdUsers,
          fetchImpl,
          logger,
        });
      } catch (cleanupErr) {
        logger.error(`Cleanup failed unexpectedly: ${cleanupErr.message}`);
        if (!runError) {
          throw cleanupErr;
        }
      }
    }
  }
}

async function main(argv = process.argv.slice(2), deps = {}) {
  const runner = deps.runLoadTest || runLoadTest;
  const logger = deps.logger || console;
  const options = parseArgs(argv);
  const result = await runner({ ...options, logger });
  const evaluation = evaluateThresholds(result, options);

  if (options.jsonOut) {
    const report = buildJsonReport(result, evaluation);
    writeJsonReport(options.jsonOut, report);
  }

  if (!evaluation.passed) {
    evaluation.violations.forEach((violation) => {
      logger.error(`Threshold violation (${result.mode}): ${violation}`);
    });
  }

  const hasCleanupErrors = Boolean(result.cleanup && result.cleanup.errors.length > 0);
  const exitCode = !evaluation.passed || hasCleanupErrors ? 1 : 0;
  return { result, evaluation, exitCode };
}

if (require.main === module) {
  main()
    .then(({ exitCode }) => {
      if (exitCode !== 0) {
        process.exitCode = exitCode;
      }
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = {
  parseArgs,
  runLoadTest,
  cleanupRun,
  evaluateThresholds,
  buildJsonReport,
  writeJsonReport,
  main,
};
