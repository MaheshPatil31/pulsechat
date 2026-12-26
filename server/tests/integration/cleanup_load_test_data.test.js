const RedisMock = require('ioredis-mock');
const User = require('../../src/models/User');
const Room = require('../../src/models/Room');
const Message = require('../../src/models/Message');
const ephemeralService = require('../../src/services/ephemeral.service');
const {
  ALL_LOAD_TEST_USERS_REGEX,
  buildUsernameRegex,
  formatSafeConnectionTarget,
  parseArgs,
  runCleanup,
  main,
} = require('../../../scripts/cleanup-load-test-data');

const createCaptureLogger = () => {
  const logs = [];
  const errors = [];
  return {
    logs,
    errors,
    log: (msg) => logs.push(String(msg)),
    error: (msg) => errors.push(String(msg)),
    text: () => logs.join('\n'),
  };
};

describe('Safe Load-Test Cleanup Utility (scripts/cleanup-load-test-data.js)', () => {
  let redis;

  beforeEach(() => {
    redis = new RedisMock();
    ephemeralService.setRedis(redis);
  });

  afterEach(async () => {
    ephemeralService.setRedis(null);
    await redis.flushall();
  });

  const createUser = async (username) => {
    return User.create({
      username,
      email: `${username}@example.com`,
      passwordHash: 'hashed_password_placeholder',
    });
  };

  describe('CLI argument parsing & strict username pattern matching', () => {
    it('parses --run-id, --all-load-test-users, and --confirm safely', () => {
      expect(parseArgs(['--run-id', '1797333396'])).toEqual({
        help: false,
        runId: '1797333396',
        allLoadTestUsers: false,
        confirm: false,
      });

      expect(parseArgs(['--run-id=1797333396', '--confirm'])).toEqual({
        help: false,
        runId: '1797333396',
        allLoadTestUsers: false,
        confirm: true,
      });

      expect(parseArgs(['--all-load-test-users', '--confirm'])).toEqual({
        help: false,
        runId: undefined,
        allLoadTestUsers: true,
        confirm: true,
      });
    });

    it('rejects missing scope, conflicting scopes, unknown flags, and unsafe run IDs', () => {
      expect(() => parseArgs([])).toThrow(/specify either --run-id/i);
      expect(() => parseArgs(['--confirm'])).toThrow(/specify either --run-id/i);
      expect(() => parseArgs(['--run-id', '1797333396', '--all-load-test-users'])).toThrow(
        /Cannot combine/i
      );
      expect(() => parseArgs(['--run-id'])).toThrow(/Missing value for --run-id/i);
      expect(() => parseArgs(['--run-id', '1797333396', '--comfirm'])).toThrow(/Unknown argument/i);
      expect(() => parseArgs(['--run-id', '.*'])).toThrow(/Invalid --run-id/i);
      expect(() => parseArgs(['--run-id', '1797_bad'])).toThrow(/Invalid --run-id/i);
    });

    it('matches exact loadhost_<runId> and load_<runId>_<clientIndex> patterns only', () => {
      // Exact matches for --all-load-test-users
      expect(ALL_LOAD_TEST_USERS_REGEX.test('loadhost_1797333396')).toBe(true);
      expect(ALL_LOAD_TEST_USERS_REGEX.test('load_1797333396_0')).toBe(true);
      expect(ALL_LOAD_TEST_USERS_REGEX.test('load_1797333396_49')).toBe(true);

      // Lookalike / normal usernames that must NEVER match
      const nonMatching = [
        'alice',
        'bob',
        'loader_real',
        'loadhost',
        'loadhost_',
        'loadhost_admin',
        'loadhost_1797333396_0',
        'loadhost_1797333396_extra',
        'my_loadhost_1797333396',
        'LOADHOST_1797333396',
        'load_alice_1',
        'load_test_2',
        'load_1797333396',
        'load_1797333396_',
        'load_1797333396_abc',
        'load_1797333396_0_extra',
        'xload_1797333396_0',
      ];
      for (const name of nonMatching) {
        expect(ALL_LOAD_TEST_USERS_REGEX.test(name)).toBe(false);
      }

      // Specific runId regex matches only that run
      const runRegex = buildUsernameRegex({ runId: '1797333396' });
      expect(runRegex.test('loadhost_1797333396')).toBe(true);
      expect(runRegex.test('load_1797333396_0')).toBe(true);
      expect(runRegex.test('loadhost_17973333960')).toBe(false);
      expect(runRegex.test('loadhost_1797339999')).toBe(false);
      expect(runRegex.test('load_1797339999_0')).toBe(false);
    });

    it('redacts credentials and query params when formatting MongoDB and Redis targets', () => {
      expect(
        formatSafeConnectionTarget(
          'mongodb+srv://dbuser:supersecret@cluster0.example.mongodb.net/pulsechat?retryWrites=true&w=majority'
        )
      ).toBe('mongodb+srv://cluster0.example.mongodb.net/pulsechat');

      expect(
        formatSafeConnectionTarget('mongodb://admin:pass123@localhost:27017/realtimechat?authSource=admin')
      ).toBe('mongodb://localhost:27017/realtimechat');

      expect(
        formatSafeConnectionTarget('rediss://default:topsecret@us1-example.upstash.io:6379')
      ).toBe('rediss://us1-example.upstash.io:6379');
    });
  });

  describe('dry-run, --run-id, and --all-load-test-users behavior', () => {
    const seedFixture = async () => {
      // Normal and lookalike users (must NEVER be deleted)
      const alice = await createUser('alice');
      const bob = await createUser('bob');
      const loaderReal = await createUser('loader_real');
      const loadhostAdmin = await createUser('loadhost_admin');
      const loadAlice1 = await createUser('load_alice_1');
      const loadPartial = await createUser('load_1797333396');

      // Run 1: 1797333396
      const run1Host = await createUser('loadhost_1797333396');
      const run1Client0 = await createUser('load_1797333396_0');
      const run1Client1 = await createUser('load_1797333396_1');

      // Run 2: 1797339999
      const run2Host = await createUser('loadhost_1797339999');
      const run2Client0 = await createUser('load_1797339999_0');

      // 1. Public room created by run1Host
      const run1Room = await Room.create({
        name: 'load_1797333396',
        type: 'public',
        createdBy: run1Host._id,
        members: [
          { userId: run1Host._id, role: 'admin' },
          { userId: run1Client0._id, role: 'member' },
          { userId: run1Client1._id, role: 'member' },
        ],
      });
      await Message.create([
        { roomId: run1Room._id, senderId: run1Client0._id, content: 'run1 msg 1' },
        { roomId: run1Room._id, senderId: run1Client1._id, content: 'run1 msg 2' },
      ]);

      // 2. Public room created by run2Host
      const run2Room = await Room.create({
        name: 'load_1797339999',
        type: 'public',
        createdBy: run2Host._id,
        members: [
          { userId: run2Host._id, role: 'admin' },
          { userId: run2Client0._id, role: 'member' },
        ],
      });
      await Message.create({
        roomId: run2Room._id,
        senderId: run2Client0._id,
        content: 'run2 msg 1',
      });

      // 3. Normal user's public room that run1Client0 joined and posted in
      const aliceRoom = await Room.create({
        name: 'alice-general',
        type: 'public',
        createdBy: alice._id,
        members: [
          { userId: alice._id, role: 'admin' },
          { userId: bob._id, role: 'member' },
          { userId: run1Client0._id, role: 'member' },
        ],
      });
      await Message.create([
        {
          roomId: aliceRoom._id,
          senderId: alice._id,
          content: 'alice hello',
          deliveredTo: [alice._id, run1Client0._id],
          readBy: [
            { userId: alice._id, readAt: new Date() },
            { userId: run1Client0._id, readAt: new Date() },
          ],
        },
        { roomId: aliceRoom._id, senderId: run1Client0._id, content: 'load user stray msg' },
      ]);

      // 4. Normal DM between alice and bob (must stay)
      const normalDm = await Room.create({
        type: 'dm',
        dmKey: [alice._id.toString(), bob._id.toString()].sort().join('_'),
        createdBy: alice._id,
        members: [
          { userId: alice._id, role: 'member' },
          { userId: bob._id, role: 'member' },
        ],
      });
      await Message.create({
        roomId: normalDm._id,
        senderId: alice._id,
        content: 'hey bob',
      });

      // 5. DM involving run1Client1 and alice (should be removed when run1 is cleaned)
      const loadDm = await Room.create({
        type: 'dm',
        dmKey: [alice._id.toString(), run1Client1._id.toString()].sort().join('_'),
        createdBy: run1Client1._id,
        members: [
          { userId: alice._id, role: 'member' },
          { userId: run1Client1._id, role: 'member' },
        ],
      });
      await Message.create({
        roomId: loadDm._id,
        senderId: run1Client1._id,
        content: 'dm from load user',
      });

      // 6. Redis keys: presence, rate-limit, room caches, and ephemeral rooms
      await redis.sadd(`presence:sockets:${run1Host._id}`, 'sock-r1h');
      await redis.set(`ratelimit:msg:${run1Client0._id}`, '15');
      await redis.sadd(`presence:sockets:${run2Host._id}`, 'sock-r2h');
      await redis.sadd(`presence:sockets:${alice._id}`, 'sock-alice');
      await redis.set(`ratelimit:msg:${alice._id}`, '3');

      await redis.sadd(
        `room:members:${run1Room._id}`,
        run1Host._id.toString(),
        run1Client0._id.toString()
      );
      await redis.rpush(`room:messages:${run1Room._id}`, JSON.stringify({ content: 'run1 msg 1' }));

      await redis.sadd(
        `room:members:${aliceRoom._id}`,
        alice._id.toString(),
        bob._id.toString(),
        run1Client0._id.toString()
      );
      await redis.rpush(`room:messages:${aliceRoom._id}`, JSON.stringify({ content: 'alice hello' }));

      const run1Eph = await ephemeralService.createRoom(run1Host._id.toString(), {
        name: 'load_eph_1797333396',
        ttlMinutes: 5,
        memberIds: [run1Client0._id.toString()],
      });
      await ephemeralService.createMessage({
        roomId: run1Eph._id,
        senderId: run1Client0._id.toString(),
        senderUsername: run1Client0.username,
        content: 'ephemeral load msg',
        clientMsgId: 'lt-eph-1',
      });

      const aliceEph = await ephemeralService.createRoom(alice._id.toString(), {
        name: 'alice-eph',
        ttlMinutes: 5,
        memberIds: [bob._id.toString(), run1Client0._id.toString()],
      });

      return {
        normalUsers: [alice, bob, loaderReal, loadhostAdmin, loadAlice1, loadPartial],
        alice,
        bob,
        run1Users: [run1Host, run1Client0, run1Client1],
        run2Users: [run2Host, run2Client0],
        run1Room,
        run2Room,
        aliceRoom,
        normalDm,
        loadDm,
        run1Eph,
        aliceEph,
      };
    };

    it('performs a dry run without --confirm, reports matches, and deletes nothing', async () => {
      const fx = await seedFixture();
      const logger = createCaptureLogger();

      const beforeUsers = await User.countDocuments();
      const beforeRooms = await Room.countDocuments();
      const beforeMessages = await Message.countDocuments();

      const outcome = await main(['--run-id', '1797333396'], {
        redis,
        logger,
        skipDbConnect: true,
      });

      expect(outcome.executed).toBe(false);
      expect(outcome.result).toBeNull();
      expect(outcome.plan.users.map((u) => u.username)).toEqual([
        'load_1797333396_0',
        'load_1797333396_1',
        'loadhost_1797333396',
      ]);
      expect(outcome.plan.roomsToDelete.map((r) => r.id).sort()).toEqual(
        [fx.run1Room._id.toString(), fx.loadDm._id.toString()].sort()
      );
      expect(outcome.plan.membershipOnlyRooms.map((r) => r.id)).toEqual([fx.aliceRoom._id.toString()]);
      expect(outcome.plan.messages.total).toBe(4); // 2 in run1Room + 1 in loadDm + 1 in aliceRoom

      const report = logger.text();
      expect(report).toContain('DRY RUN (no changes made)');
      expect(report).toContain('Matching users     : 3');
      expect(report).toContain('loadhost_1797333396');
      expect(report).toContain('load_1797333396_0');
      expect(report).toContain('load_1797333396_1');
      expect(report).toContain('--confirm');

      // Nothing was deleted or modified in MongoDB or Redis
      expect(await User.countDocuments()).toBe(beforeUsers);
      expect(await Room.countDocuments()).toBe(beforeRooms);
      expect(await Message.countDocuments()).toBe(beforeMessages);
      expect(await redis.exists(`presence:sockets:${fx.run1Users[0]._id}`)).toBe(1);
      expect(await redis.exists(`ephemeral:room:${fx.run1Eph._id}`)).toBe(1);
      expect(await redis.sismember(`room:members:${fx.aliceRoom._id}`, fx.run1Users[1]._id.toString())).toBe(
        1
      );
    });

    it('deletes ONLY the selected run when --run-id and --confirm are provided, preserving normal users and other runs', async () => {
      const fx = await seedFixture();
      const logger = createCaptureLogger();

      const outcome = await main(['--run-id', '1797333396', '--confirm'], {
        redis,
        logger,
        skipDbConnect: true,
      });

      expect(outcome.executed).toBe(true);
      expect(outcome.result).toMatchObject({
        deletedUsers: 3,
        deletedRooms: 2,
        updatedRoomMemberships: 1,
        deletedMessages: 4,
      });

      // Run 1 users deleted; normal/lookalike users AND Run 2 users preserved
      const remainingUsernames = (await User.find().select('username').lean())
        .map((u) => u.username)
        .sort();
      expect(remainingUsernames).toEqual(
        [
          ...fx.normalUsers.map((u) => u.username),
          ...fx.run2Users.map((u) => u.username),
        ].sort()
      );

      // Run 1 room and loadDm deleted; Run 2 room, aliceRoom, and normalDm preserved
      expect(await Room.findById(fx.run1Room._id)).toBeNull();
      expect(await Room.findById(fx.loadDm._id)).toBeNull();
      expect(await Room.findById(fx.run2Room._id)).not.toBeNull();
      expect(await Room.findById(fx.normalDm._id)).not.toBeNull();

      // aliceRoom survived with run1Client0 removed from members & alice's message intact
      const refreshedAliceRoom = await Room.findById(fx.aliceRoom._id).lean();
      expect(refreshedAliceRoom.members.map((m) => m.userId.toString()).sort()).toEqual(
        [fx.alice._id.toString(), fx.bob._id.toString()].sort()
      );

      const aliceRoomMessages = await Message.find({ roomId: fx.aliceRoom._id }).lean();
      expect(aliceRoomMessages).toHaveLength(1);
      expect(aliceRoomMessages[0].content).toBe('alice hello');
      expect(aliceRoomMessages[0].deliveredTo.map((id) => id.toString())).toEqual([
        fx.alice._id.toString(),
      ]);
      expect(aliceRoomMessages[0].readBy.map((r) => r.userId.toString())).toEqual([
        fx.alice._id.toString(),
      ]);

      // Run 2 message and normal DM message preserved
      expect(await Message.countDocuments({ roomId: fx.run2Room._id })).toBe(1);
      expect(await Message.countDocuments({ roomId: fx.normalDm._id })).toBe(1);

      // Run 1 Redis keys & ephemeral room deleted
      expect(await redis.exists(`presence:sockets:${fx.run1Users[0]._id}`)).toBe(0);
      expect(await redis.exists(`ratelimit:msg:${fx.run1Users[1]._id}`)).toBe(0);
      expect(await redis.exists(`room:members:${fx.run1Room._id}`)).toBe(0);
      expect(await redis.exists(`room:messages:${fx.run1Room._id}`)).toBe(0);
      expect(await redis.exists(`ephemeral:room:${fx.run1Eph._id}`)).toBe(0);
      expect(await redis.exists(`ephemeral:msgs:${fx.run1Eph._id}`)).toBe(0);
      expect(await redis.exists(`ephemeral:code:${fx.run1Eph.inviteCode}`)).toBe(0);
      expect(await redis.keys(`ephemeral:dedup:${fx.run1Eph._id}:*`)).toHaveLength(0);

      // Surviving room caches updated accurately
      expect(
        await redis.sismember(`room:members:${fx.aliceRoom._id}`, fx.run1Users[1]._id.toString())
      ).toBe(0);
      expect(
        await redis.sismember(`room:members:${fx.aliceRoom._id}`, fx.alice._id.toString())
      ).toBe(1);
      // Message cache invalidated because a load-test message was deleted from aliceRoom
      expect(await redis.exists(`room:messages:${fx.aliceRoom._id}`)).toBe(0);

      // Alice's ephemeral room preserved, with load-test user removed from members
      expect(await redis.exists(`ephemeral:room:${fx.aliceEph._id}`)).toBe(1);
      expect(
        await redis.sismember(`ephemeral:members:${fx.aliceEph._id}`, fx.run1Users[1]._id.toString())
      ).toBe(0);
      expect(
        await redis.sismember(`ephemeral:members:${fx.aliceEph._id}`, fx.alice._id.toString())
      ).toBe(1);

      // Normal user & Run 2 Redis keys preserved
      expect(await redis.exists(`presence:sockets:${fx.alice._id}`)).toBe(1);
      expect(await redis.exists(`ratelimit:msg:${fx.alice._id}`)).toBe(1);
      expect(await redis.exists(`presence:sockets:${fx.run2Users[0]._id}`)).toBe(1);
    });

    it('deletes all matching load-test runs with --all-load-test-users --confirm while preserving all normal and lookalike users', async () => {
      const fx = await seedFixture();
      const logger = createCaptureLogger();

      const outcome = await runCleanup({
        allLoadTestUsers: true,
        confirm: true,
        redis,
        logger,
      });

      expect(outcome.executed).toBe(true);
      expect(outcome.result.deletedUsers).toBe(5); // 3 from run1 + 2 from run2
      expect(outcome.result.deletedRooms).toBe(3); // run1Room + run2Room + loadDm
      expect(outcome.result.deletedMessages).toBe(5); // 2 + 1 + 1 + 1

      // Every normal and lookalike user is preserved
      const remainingUsernames = (await User.find().select('username').lean())
        .map((u) => u.username)
        .sort();
      expect(remainingUsernames).toEqual(fx.normalUsers.map((u) => u.username).sort());

      // Normal rooms & messages remain intact
      expect(await Room.findById(fx.aliceRoom._id)).not.toBeNull();
      expect(await Room.findById(fx.normalDm._id)).not.toBeNull();
      expect(await Room.findById(fx.run1Room._id)).toBeNull();
      expect(await Room.findById(fx.run2Room._id)).toBeNull();
      expect(await Message.countDocuments({ roomId: fx.aliceRoom._id })).toBe(1);
      expect(await Message.countDocuments({ roomId: fx.normalDm._id })).toBe(1);

      // Normal user Redis keys remain intact, load-test user Redis keys removed
      expect(await redis.exists(`presence:sockets:${fx.alice._id}`)).toBe(1);
      expect(await redis.exists(`ratelimit:msg:${fx.alice._id}`)).toBe(1);
      expect(await redis.exists(`presence:sockets:${fx.run1Users[0]._id}`)).toBe(0);
      expect(await redis.exists(`presence:sockets:${fx.run2Users[0]._id}`)).toBe(0);
    });
  });
});
