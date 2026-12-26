/*
 * Safe cleanup utility for old load-test data.
 *
 * Defaults to a read-only dry run. Pass --confirm to perform deletions.
 *
 * Usage:
 *   node scripts/cleanup-load-test-data.js --run-id 1797333396
 *   node scripts/cleanup-load-test-data.js --run-id 1797333396 --confirm
 *   node scripts/cleanup-load-test-data.js --all-load-test-users
 *   node scripts/cleanup-load-test-data.js --all-load-test-users --confirm
 */
const path = require('path');

const serverNodeModules = path.resolve(__dirname, '../server/node_modules');
const mongoose = require(
  require.resolve('mongoose', { paths: [__dirname, serverNodeModules] })
);

const User = require('../server/src/models/User');
const Room = require('../server/src/models/Room');
const Message = require('../server/src/models/Message');

const ALL_LOAD_TEST_USERS_REGEX = /^(?:loadhost_\d+|load_\d+_\d+)$/;
const VALID_RUN_ID_REGEX = /^[a-zA-Z0-9-]+$/;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildUsernameRegex({ runId, allLoadTestUsers }) {
  if (runId !== undefined) {
    if (typeof runId !== 'string' || !VALID_RUN_ID_REGEX.test(runId)) {
      throw new Error(
        `Invalid --run-id "${runId}". Expected alphanumeric/hyphen characters only (e.g. 1797333396).`
      );
    }
    const escaped = escapeRegex(runId);
    return new RegExp(`^(?:loadhost_${escaped}|load_${escaped}_\\d+)$`);
  }

  if (allLoadTestUsers) {
    return ALL_LOAD_TEST_USERS_REGEX;
  }

  throw new Error('Specify either --run-id <runId> or --all-load-test-users.');
}

function getUsageText() {
  return [
    'Usage:',
    '  node scripts/cleanup-load-test-data.js --run-id <runId> [--confirm]',
    '  node scripts/cleanup-load-test-data.js --all-load-test-users [--confirm]',
    '',
    'Options:',
    '  --run-id <runId>       Target only loadhost_<runId> and load_<runId>_<clientIndex>',
    '  --all-load-test-users  Target all users matching loadhost_<digits> or load_<digits>_<digits>',
    '  --confirm              Execute the cleanup (without this flag, only a dry run is performed)',
    '  -h, --help             Show this help message',
  ].join('\n');
}

function parseArgs(argv = process.argv.slice(2)) {
  let runId;
  let allLoadTestUsers = false;
  let confirm = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--confirm') {
      confirm = true;
    } else if (arg === '--all-load-test-users') {
      allLoadTestUsers = true;
    } else if (arg === '--run-id') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --run-id.');
      }
      runId = next;
      i += 1;
    } else if (arg.startsWith('--run-id=')) {
      runId = arg.slice('--run-id='.length);
      if (!runId) {
        throw new Error('Missing value for --run-id.');
      }
    } else {
      throw new Error(`Unknown argument "${arg}".\n\n${getUsageText()}`);
    }
  }

  if (help) {
    return { help: true, runId, allLoadTestUsers, confirm };
  }

  if (runId !== undefined && allLoadTestUsers) {
    throw new Error('Cannot combine --run-id and --all-load-test-users. Choose one scope.');
  }

  if (runId === undefined && !allLoadTestUsers) {
    throw new Error(
      `You must specify either --run-id <runId> or --all-load-test-users.\n\n${getUsageText()}`
    );
  }

  // Validate runId format early
  buildUsernameRegex({ runId, allLoadTestUsers });

  return { help: false, runId, allLoadTestUsers, confirm };
}

async function scanRedisKeys(redis, pattern) {
  const matched = [];
  let cursor = '0';
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = String(nextCursor);
    for (const key of keys) {
      matched.push(key);
    }
  } while (cursor !== '0');
  return matched;
}

async function buildCleanupPlan({ runId, allLoadTestUsers, redis = null } = {}) {
  const usernameRegex = buildUsernameRegex({ runId, allLoadTestUsers });
  const scope = runId !== undefined ? `--run-id ${runId}` : '--all-load-test-users';

  // Strictly scoped user query using exact regex pattern + in-memory verification
  const rawUsers = await User.find({ username: usernameRegex })
    .select('_id username email')
    .sort({ username: 1 })
    .lean();

  const users = rawUsers
    .filter((u) => usernameRegex.test(u.username))
    .map((u) => ({
      id: u._id.toString(),
      _id: u._id,
      username: u.username,
      email: u.email,
    }));

  const matchedUserObjectIds = users.map((u) => u._id);
  const matchedUserIdSet = new Set(users.map((u) => u.id));

  if (users.length === 0) {
    return {
      scope,
      usernamePattern: usernameRegex.toString(),
      users: [],
      roomsToDelete: [],
      membershipOnlyRooms: [],
      messages: {
        total: 0,
        inDeletedRooms: 0,
        byMatchedUsersInSurvivingRooms: 0,
        survivingRoomIdsWithDeletedMessages: [],
      },
      redis: {
        available: Boolean(redis),
        ephemeralRoomsToDelete: [],
        ephemeralMembershipRemovals: [],
        keysToDelete: [],
        setMemberRemovals: [],
      },
    };
  }

  // Find only rooms that explicitly reference at least one matched load-test user
  const candidateRooms = await Room.find({
    $or: [
      { createdBy: { $in: matchedUserObjectIds } },
      { 'members.userId': { $in: matchedUserObjectIds } },
    ],
  })
    .select('_id name type createdBy dmKey members')
    .lean();

  const roomsToDelete = [];
  const membershipOnlyRooms = [];

  for (const room of candidateRooms) {
    const roomId = room._id.toString();
    const createdByStr = room.createdBy ? room.createdBy.toString() : null;
    const isCreatedByMatched = createdByStr ? matchedUserIdSet.has(createdByStr) : false;
    const matchedMembersInRoom = (room.members || [])
      .map((m) => m.userId?.toString())
      .filter((id) => id && matchedUserIdSet.has(id));

    if (room.type === 'dm') {
      // Remove 1:1 DM rooms that belong to a matched load-test user
      roomsToDelete.push({
        id: roomId,
        _id: room._id,
        name: room.name || room.dmKey || '(dm)',
        type: room.type,
        reason: 'dm-with-load-test-user',
      });
    } else if (isCreatedByMatched) {
      roomsToDelete.push({
        id: roomId,
        _id: room._id,
        name: room.name || '(unnamed)',
        type: room.type,
        reason: 'created-by-load-test-user',
      });
    } else if (matchedMembersInRoom.length > 0) {
      membershipOnlyRooms.push({
        id: roomId,
        _id: room._id,
        name: room.name || '(unnamed)',
        type: room.type,
        matchedMemberIds: matchedMembersInRoom,
      });
    }
  }

  const roomsToDeleteObjectIds = roomsToDelete.map((r) => r._id);

  const inDeletedRoomsCount = roomsToDeleteObjectIds.length
    ? await Message.countDocuments({ roomId: { $in: roomsToDeleteObjectIds } })
    : 0;

  const survivingMessagesFilter = roomsToDeleteObjectIds.length
    ? {
        senderId: { $in: matchedUserObjectIds },
        roomId: { $nin: roomsToDeleteObjectIds },
      }
    : { senderId: { $in: matchedUserObjectIds } };

  const survivingUserMessages = await Message.find(survivingMessagesFilter)
    .select('_id roomId')
    .lean();

  const byMatchedUsersInSurvivingRoomsCount = survivingUserMessages.length;
  const survivingRoomIdsWithDeletedMessages = [
    ...new Set(survivingUserMessages.map((m) => m.roomId.toString())),
  ];

  // Inspect Redis keys (read-only)
  const keysToDeleteSet = new Set();
  const setMemberRemovals = [];
  const ephemeralRoomsToDelete = [];
  const ephemeralMembershipRemovals = [];

  if (redis) {
    // Per-user presence, rate-limit, and ephemeral user_rooms keys
    for (const userId of matchedUserIdSet) {
      for (const key of [
        `presence:sockets:${userId}`,
        `ratelimit:msg:${userId}`,
        `ephemeral:user_rooms:${userId}`,
      ]) {
        if ((await redis.exists(key)) === 1) {
          keysToDeleteSet.add(key);
        }
      }
    }

    // MongoDB room caches for deleted rooms
    for (const room of roomsToDelete) {
      for (const key of [`room:members:${room.id}`, `room:messages:${room.id}`]) {
        if ((await redis.exists(key)) === 1) {
          keysToDeleteSet.add(key);
        }
      }
    }

    // MongoDB room member cache removals for surviving rooms
    for (const room of membershipOnlyRooms) {
      const key = `room:members:${room.id}`;
      if ((await redis.exists(key)) === 1) {
        setMemberRemovals.push({ key, members: room.matchedMemberIds });
      }
    }

    // Invalidate message cache on surviving rooms where load-test messages will be removed
    for (const roomId of survivingRoomIdsWithDeletedMessages) {
      const key = `room:messages:${roomId}`;
      if ((await redis.exists(key)) === 1) {
        keysToDeleteSet.add(key);
      }
    }

    // Discover related ephemeral Redis rooms via user_rooms sets and SCAN of ephemeral:room:*
    const candidateEphemeralRoomIds = new Set();
    for (const userId of matchedUserIdSet) {
      const ids = await redis.smembers(`ephemeral:user_rooms:${userId}`);
      for (const id of ids) {
        candidateEphemeralRoomIds.add(id);
      }
    }

    const allEphemeralRoomKeys = await scanRedisKeys(redis, 'ephemeral:room:*');
    for (const key of allEphemeralRoomKeys) {
      const roomId = key.slice('ephemeral:room:'.length);
      if (roomId) {
        candidateEphemeralRoomIds.add(roomId);
      }
    }

    for (const roomId of candidateEphemeralRoomIds) {
      const data = await redis.hgetall(`ephemeral:room:${roomId}`);
      const memberIds = await redis.smembers(`ephemeral:members:${roomId}`);
      const isCreatedByMatched = Boolean(data?.createdBy && matchedUserIdSet.has(data.createdBy));
      const matchedMembers = memberIds.filter((id) => matchedUserIdSet.has(id));

      if (!isCreatedByMatched && matchedMembers.length === 0) {
        continue;
      }

      if (isCreatedByMatched) {
        const messageCount = await redis.llen(`ephemeral:msgs:${roomId}`);
        const dedupKeys = await scanRedisKeys(redis, `ephemeral:dedup:${roomId}:*`);
        const roomKeys = [
          `ephemeral:room:${roomId}`,
          `ephemeral:members:${roomId}`,
          `ephemeral:msgs:${roomId}`,
          ...(data.inviteCode ? [`ephemeral:code:${data.inviteCode}`] : []),
          ...dedupKeys,
        ];

        for (const k of roomKeys) {
          if ((await redis.exists(k)) === 1) {
            keysToDeleteSet.add(k);
          }
        }

        // Remove this deleted ephemeral room from any non-matched members' user_rooms sets
        for (const memberId of memberIds) {
          if (!matchedUserIdSet.has(memberId)) {
            setMemberRemovals.push({
              key: `ephemeral:user_rooms:${memberId}`,
              members: [roomId],
            });
          }
        }

        ephemeralRoomsToDelete.push({
          id: roomId,
          name: data.name || '(unnamed ephemeral)',
          messageCount,
          createdBy: data.createdBy,
        });
      } else {
        // Ephemeral room created by a normal user: only remove matched users' membership
        ephemeralMembershipRemovals.push({
          id: roomId,
          name: data?.name || '(unnamed ephemeral)',
          matchedMemberIds: matchedMembers,
        });
        setMemberRemovals.push({
          key: `ephemeral:members:${roomId}`,
          members: matchedMembers,
        });
      }
    }
  }

  return {
    scope,
    usernamePattern: usernameRegex.toString(),
    users,
    roomsToDelete,
    membershipOnlyRooms,
    messages: {
      total: inDeletedRoomsCount + byMatchedUsersInSurvivingRoomsCount,
      inDeletedRooms: inDeletedRoomsCount,
      byMatchedUsersInSurvivingRooms: byMatchedUsersInSurvivingRoomsCount,
      survivingRoomIdsWithDeletedMessages,
    },
    redis: {
      available: Boolean(redis),
      ephemeralRoomsToDelete,
      ephemeralMembershipRemovals,
      keysToDelete: [...keysToDeleteSet].sort(),
      setMemberRemovals,
    },
  };
}

async function executeCleanupPlan(plan, { redis = null } = {}) {
  const matchedUserObjectIds = plan.users.map((u) => u._id);
  if (matchedUserObjectIds.length === 0) {
    return {
      deletedUsers: 0,
      deletedRooms: 0,
      updatedRoomMemberships: 0,
      deletedMessages: 0,
      deletedRedisKeys: 0,
      updatedRedisSets: 0,
    };
  }

  const roomsToDeleteObjectIds = plan.roomsToDelete.map((r) => r._id);
  const membershipOnlyRoomObjectIds = plan.membershipOnlyRooms.map((r) => r._id);

  // 1. Delete rooms created by load-test users and their DM rooms (exact _id filter)
  let deletedRooms = 0;
  if (roomsToDeleteObjectIds.length > 0) {
    const res = await Room.deleteMany({ _id: { $in: roomsToDeleteObjectIds } });
    deletedRooms = res.deletedCount || 0;
  }

  // 2. Remove matched users from memberships in surviving rooms (exact _id filter)
  let updatedRoomMemberships = 0;
  if (membershipOnlyRoomObjectIds.length > 0) {
    const res = await Room.updateMany(
      { _id: { $in: membershipOnlyRoomObjectIds } },
      { $pull: { members: { userId: { $in: matchedUserObjectIds } } } }
    );
    updatedRoomMemberships = res.modifiedCount || 0;
  }

  // 3. Delete messages belonging to deleted rooms or sent by matched load-test users (exact ID filters)
  let deletedMessages = 0;
  const messageOrConditions = [];
  if (roomsToDeleteObjectIds.length > 0) {
    messageOrConditions.push({ roomId: { $in: roomsToDeleteObjectIds } });
  }
  messageOrConditions.push({ senderId: { $in: matchedUserObjectIds } });

  const msgRes = await Message.deleteMany({ $or: messageOrConditions });
  deletedMessages = msgRes.deletedCount || 0;

  // Clean delivery/read receipt references from remaining messages in surviving rooms
  if (membershipOnlyRoomObjectIds.length > 0) {
    await Message.updateMany(
      { roomId: { $in: membershipOnlyRoomObjectIds } },
      {
        $pull: {
          deliveredTo: { $in: matchedUserObjectIds },
          readBy: { userId: { $in: matchedUserObjectIds } },
        },
      }
    );
  }

  // 4. Clean up related Redis keys and set memberships
  let deletedRedisKeys = 0;
  let updatedRedisSets = 0;
  if (redis) {
    for (const removal of plan.redis.setMemberRemovals) {
      if (removal.members.length > 0) {
        await redis.srem(removal.key, ...removal.members);
        updatedRedisSets += 1;
      }
    }

    const BATCH_SIZE = 100;
    for (let i = 0; i < plan.redis.keysToDelete.length; i += BATCH_SIZE) {
      const batch = plan.redis.keysToDelete.slice(i, i + BATCH_SIZE);
      const removed = await redis.del(...batch);
      deletedRedisKeys += removed;
    }
  }

  // 5. Delete the matched load-test user accounts (exact _id and exact username filter)
  const matchedUsernames = plan.users.map((u) => u.username);
  const userRes = await User.deleteMany({
    _id: { $in: matchedUserObjectIds },
    username: { $in: matchedUsernames },
  });
  const deletedUsers = userRes.deletedCount || 0;

  return {
    deletedUsers,
    deletedRooms,
    updatedRoomMemberships,
    deletedMessages,
    deletedRedisKeys,
    updatedRedisSets,
  };
}

function formatSafeConnectionTarget(rawUrl, fallbackDbName) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return fallbackDbName ? `(unknown host)/${fallbackDbName}` : '(unknown)';
  }
  try {
    const parsed = new URL(rawUrl);
    const protocol = parsed.protocol;
    const host = parsed.host || '(unknown host)';
    const pathname = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    const dbSegment = pathname || (fallbackDbName ? `/${fallbackDbName}` : '');
    return `${protocol}//${host}${dbSegment}`;
  } catch {
    return fallbackDbName ? `(redacted host)/${fallbackDbName}` : '(redacted)';
  }
}

function getSafeMongoTarget(mongoUri) {
  const conn = mongoose.connection;
  const dbName = conn && conn.readyState === 1 && conn.name ? conn.name : undefined;
  return formatSafeConnectionTarget(mongoUri, dbName);
}

function formatPlanReport(plan, { confirm = false, mongoTarget, redisTarget } = {}) {
  const lines = [];
  lines.push('=== Load-Test Data Cleanup Report ===');
  lines.push(`Mode               : ${confirm ? 'CONFIRMED (executing cleanup)' : 'DRY RUN (no changes made)'}`);
  if (mongoTarget) {
    lines.push(`Target database    : ${mongoTarget}`);
  }
  if (redisTarget) {
    lines.push(`Target Redis       : ${redisTarget}`);
  }
  lines.push(`Scope              : ${plan.scope}`);
  lines.push(`Username pattern   : ${plan.usernamePattern}`);
  lines.push(`Matching users     : ${plan.users.length}`);

  if (plan.users.length > 0) {
    lines.push('Usernames to delete:');
    for (const user of plan.users) {
      lines.push(`  - ${user.username} (${user.id})`);
    }
  }

  lines.push(`Rooms to delete    : ${plan.roomsToDelete.length}`);
  for (const room of plan.roomsToDelete) {
    lines.push(`  - [${room.type}] ${room.name} (${room.id}) — ${room.reason}`);
  }

  lines.push(`Room memberships to pull : ${plan.membershipOnlyRooms.length}`);
  for (const room of plan.membershipOnlyRooms) {
    lines.push(
      `  - [${room.type}] ${room.name} (${room.id}) — removing ${room.matchedMemberIds.length} member(s)`
    );
  }

  lines.push(
    `Messages to delete : ${plan.messages.total} (${plan.messages.inDeletedRooms} in deleted rooms, ${plan.messages.byMatchedUsersInSurvivingRooms} by load-test users in surviving rooms)`
  );

  if (plan.redis.available) {
    lines.push(`Ephemeral rooms to delete: ${plan.redis.ephemeralRoomsToDelete.length}`);
    for (const room of plan.redis.ephemeralRoomsToDelete) {
      lines.push(`  - [ephemeral] ${room.name} (${room.id}) — ${room.messageCount} message(s)`);
    }
    lines.push(`Redis keys to delete     : ${plan.redis.keysToDelete.length}`);
    lines.push(`Redis sets to update     : ${plan.redis.setMemberRemovals.length}`);
  } else {
    lines.push('Redis              : not connected (skipped Redis inspection)');
  }

  if (!confirm && plan.users.length > 0) {
    lines.push('');
    lines.push(`Dry run complete. Re-run with --confirm to delete this data:`);
    lines.push(`  node scripts/cleanup-load-test-data.js ${plan.scope} --confirm`);
  }

  return lines.join('\n');
}

async function runCleanup({
  runId,
  allLoadTestUsers = false,
  confirm = false,
  redis = null,
  mongoTarget,
  redisTarget,
  logger = console,
} = {}) {
  const plan = await buildCleanupPlan({ runId, allLoadTestUsers, redis });
  logger.log(formatPlanReport(plan, { confirm, mongoTarget, redisTarget }));

  if (!confirm) {
    return { executed: false, plan, result: null };
  }

  const result = await executeCleanupPlan(plan, { redis });
  logger.log('');
  logger.log('=== Cleanup Complete ===');
  logger.log(`Deleted users          : ${result.deletedUsers}`);
  logger.log(`Deleted rooms          : ${result.deletedRooms}`);
  logger.log(`Updated room members   : ${result.updatedRoomMemberships}`);
  logger.log(`Deleted messages       : ${result.deletedMessages}`);
  logger.log(`Deleted Redis keys     : ${result.deletedRedisKeys}`);
  logger.log(`Updated Redis sets     : ${result.updatedRedisSets}`);

  return { executed: true, plan, result };
}

async function main(argv = process.argv.slice(2), deps = {}) {
  const logger = deps.logger || console;
  const options = parseArgs(argv);

  if (options.help) {
    logger.log(getUsageText());
    return { help: true, executed: false, plan: null, result: null };
  }

  let shouldDisconnectDb = false;
  let redis = deps.redis !== undefined ? deps.redis : null;
  let shouldDisconnectRedis = false;
  let mongoTarget = deps.mongoTarget;
  let redisTarget = deps.redisTarget;

  try {
    const env = require('../server/src/config/env');

    if (!deps.skipDbConnect && mongoose.connection.readyState === 0) {
      const connectDB = require('../server/src/config/db');
      await connectDB();
      shouldDisconnectDb = true;
    }

    if (!mongoTarget) {
      mongoTarget = getSafeMongoTarget(env.MONGO_URI);
    }

    if (deps.redis === undefined) {
      const { createRedisClient } = require('../server/src/config/redis');
      redisTarget = formatSafeConnectionTarget(env.REDIS_URL);
      redis = createRedisClient();
      redis.on('error', () => {});
      try {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        shouldDisconnectRedis = true;
      } catch (err) {
        logger.error(`Warning: Could not connect to Redis (${redisTarget}): ${err.message}. Continuing with MongoDB only.`);
        try {
          redis.disconnect();
        } catch {
          // ignore
        }
        redis = null;
      }
    }

    return await runCleanup({
      runId: options.runId,
      allLoadTestUsers: options.allLoadTestUsers,
      confirm: options.confirm,
      redis,
      mongoTarget,
      redisTarget,
      logger,
    });
  } finally {
    if (shouldDisconnectRedis && redis) {
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    }
    if (shouldDisconnectDb) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  ALL_LOAD_TEST_USERS_REGEX,
  buildUsernameRegex,
  formatSafeConnectionTarget,
  getSafeMongoTarget,
  parseArgs,
  buildCleanupPlan,
  executeCleanupPlan,
  formatPlanReport,
  runCleanup,
  main,
};
