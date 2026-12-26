const http = require('http');
const request = require('supertest');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');
const User = require('../../src/models/User');
const Room = require('../../src/models/Room');
const Message = require('../../src/models/Message');
const roomService = require('../../src/services/room.service');
const messageService = require('../../src/services/message.service');
const ephemeralService = require('../../src/services/ephemeral.service');
const userService = require('../../src/services/user.service');
const { parseArgs, runLoadTest } = require('../../../loadtest/loadtest');

const silentLogger = {
  log: () => {},
  error: () => {},
};

describe('Load-Test Cleanup & DM User Filtering', () => {
  let server;
  let io;
  let port;
  let redis;
  let baseUrl;

  beforeAll((done) => {
    redis = new RedisMock();
    server = http.createServer(app);
    io = initSocket(server, { redisClient: redis });
    messageService.setCacheRedis(redis);
    app.set('io', io);
    server.listen(0, () => {
      port = server.address().port;
      baseUrl = `http://localhost:${port}`;
      done();
    });
  });

  afterEach(async () => {
    await redis.flushall();
  });

  afterAll((done) => {
    app.set('io', null);
    roomService.setCacheRedis(null);
    messageService.setCacheRedis(null);
    ephemeralService.setRedis(null);
    userService.setRedis(null);
    io?.close();
    server.close(done);
  });

  const registerUser = async (username, email) => {
    const res = await request(app).post('/api/auth/register').send({
      username,
      email,
      password: 'password123',
    });
    return res.body.data;
  };

  it('parses CLI flags including --mode and --keep-data', () => {
    expect(
      parseArgs([
        '--url',
        'http://localhost:4000',
        '--clients',
        '50',
        '--messages',
        '20',
        '--mode',
        'ephemeral',
      ])
    ).toEqual({
      baseUrl: 'http://localhost:4000',
      numClients: 50,
      msgsPerClient: 20,
      mode: 'ephemeral',
      keepData: false,
    });

    expect(parseArgs(['--mode', 'mongo', '--keep-data'])).toMatchObject({
      mode: 'mongo',
      keepData: true,
    });

    expect(() => parseArgs(['--mode', 'invalid'])).toThrow(/Invalid --mode/);
  });

  it('cleans up MongoDB room, memberships, messages, and temporary users while keeping pre-existing data', async () => {
    const existing = await registerUser('real_alice', 'real_alice@example.com');
    const existingRoomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${existing.accessToken}`)
      .send({ name: 'existing-public', type: 'public' });
    const existingRoomId = existingRoomRes.body.data.room._id;

    await request(app)
      .post(`/api/rooms/${existingRoomId}/messages`)
      .set('Authorization', `Bearer ${existing.accessToken}`)
      .send({ content: 'pre-existing message' });

    const runId = 1700000000001;
    const result = await runLoadTest({
      baseUrl,
      numClients: 3,
      msgsPerClient: 2,
      mode: 'mongo',
      keepData: false,
      runId,
      logger: silentLogger,
    });

    expect(result.acked).toBe(6);
    expect(result.cleanup).toMatchObject({
      skipped: false,
      roomDeleted: true,
      usersDeleted: 4,
      usersTotal: 4,
      errors: [],
    });

    // Only pre-existing data remains
    const remainingUsers = await User.find().lean();
    expect(remainingUsers.map((u) => u.username)).toEqual(['real_alice']);

    const remainingRooms = await Room.find().lean();
    expect(remainingRooms.map((r) => r._id.toString())).toEqual([existingRoomId]);

    const remainingMessages = await Message.find().lean();
    expect(remainingMessages.map((m) => m.content)).toEqual(['pre-existing message']);

    // Load-test Redis caches are cleared
    expect(await redis.exists(`room:members:${result.roomId}`)).toBe(0);
    expect(await redis.exists(`room:messages:${result.roomId}`)).toBe(0);
    for (const userId of result.createdUserIds) {
      expect(await redis.exists(`presence:sockets:${userId}`)).toBe(0);
      expect(await redis.exists(`ratelimit:msg:${userId}`)).toBe(0);
    }
  });

  it('cleans up ephemeral Redis room, messages, dedup keys, memberships, and users while keeping pre-existing data', async () => {
    const existing = await registerUser('real_bob', 'real_bob@example.com');
    const existingEphRes = await request(app)
      .post('/api/ephemeral')
      .set('Authorization', `Bearer ${existing.accessToken}`)
      .send({ name: 'existing-eph', ttlMinutes: 5 });
    const existingEphRoom = existingEphRes.body.data.room;

    await ephemeralService.createMessage({
      roomId: existingEphRoom._id,
      senderId: existing.user.id,
      senderUsername: existing.user.username,
      content: 'keep this ephemeral msg',
      clientMsgId: 'keep-eph-1',
    });

    const runId = 1700000000002;
    const result = await runLoadTest({
      baseUrl,
      numClients: 3,
      msgsPerClient: 2,
      mode: 'ephemeral',
      keepData: false,
      runId,
      logger: silentLogger,
    });

    expect(result.acked).toBe(6);
    expect(result.cleanup).toMatchObject({
      skipped: false,
      roomDeleted: true,
      usersDeleted: 4,
      usersTotal: 4,
      errors: [],
    });

    // Pre-existing user and ephemeral room/message remain intact
    const remainingUsers = await User.find().lean();
    expect(remainingUsers.map((u) => u.username)).toEqual(['real_bob']);
    expect(await redis.exists(`ephemeral:room:${existingEphRoom._id}`)).toBe(1);
    const existingMsgs = await ephemeralService.getMessages(existing.user.id, existingEphRoom._id);
    expect(existingMsgs.messages.map((m) => m.content)).toEqual(['keep this ephemeral msg']);

    // Load-test ephemeral room keys and dedup keys are completely removed
    expect(await redis.exists(`ephemeral:room:${result.roomId}`)).toBe(0);
    expect(await redis.exists(`ephemeral:members:${result.roomId}`)).toBe(0);
    expect(await redis.exists(`ephemeral:msgs:${result.roomId}`)).toBe(0);
    const remainingDedupKeys = await redis.keys(`ephemeral:dedup:${result.roomId}:*`);
    expect(remainingDedupKeys).toHaveLength(0);
    for (const userId of result.createdUserIds) {
      expect(await redis.exists(`ephemeral:user_rooms:${userId}`)).toBe(0);
      expect(await redis.exists(`presence:sockets:${userId}`)).toBe(0);
      expect(await redis.exists(`ratelimit:msg:${userId}`)).toBe(0);
    }
  });

  it('runs cleanup via finally when a load test fails mid-run in both mongo and ephemeral modes', async () => {
    const existing = await registerUser('real_carol', 'real_carol@example.com');
    const existingRoomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${existing.accessToken}`)
      .send({ name: 'safe-room', type: 'public' });
    const existingRoomId = existingRoomRes.body.data.room._id;

    const failingSocketFactory = () => {
      const listeners = {};
      const fakeSocket = {
        connected: false,
        once(event, fn) {
          listeners[event] = fn;
          if (event === 'connect_error') {
            setImmediate(() => fn(new Error('Simulated socket failure')));
          }
        },
        close() {},
      };
      return fakeSocket;
    };

    // Failure in mongo mode after host, room, and client users are created
    await expect(
      runLoadTest({
        baseUrl,
        numClients: 3,
        msgsPerClient: 2,
        mode: 'mongo',
        keepData: false,
        runId: 1700000000003,
        socketFactory: failingSocketFactory,
        logger: silentLogger,
      })
    ).rejects.toThrow('Simulated socket failure');

    expect((await User.find().lean()).map((u) => u.username)).toEqual(['real_carol']);
    expect((await Room.find().lean()).map((r) => r._id.toString())).toEqual([existingRoomId]);

    // Failure in ephemeral mode after host, ephemeral room, and client users are created
    await expect(
      runLoadTest({
        baseUrl,
        numClients: 3,
        msgsPerClient: 2,
        mode: 'ephemeral',
        keepData: false,
        runId: 1700000000004,
        socketFactory: failingSocketFactory,
        logger: silentLogger,
      })
    ).rejects.toThrow('Simulated socket failure');

    expect((await User.find().lean()).map((u) => u.username)).toEqual(['real_carol']);
    expect(await redis.keys('ephemeral:room:*')).toHaveLength(0);
    expect(await redis.keys('ephemeral:user_rooms:*')).toHaveLength(0);
  });

  it('preserves load-test data when --keep-data is enabled and hides load-test users from Direct Messages', async () => {
    const alice = await registerUser('alice_dm_view', 'alice_dm_view@example.com');
    const loader = await registerUser('loader_real', 'loader_real@example.com');

    const mongoResult = await runLoadTest({
      baseUrl,
      numClients: 2,
      msgsPerClient: 2,
      mode: 'mongo',
      keepData: true,
      runId: 1700000000005,
      logger: silentLogger,
    });

    expect(mongoResult.cleanup.skipped).toBe(true);
    expect(await Room.findById(mongoResult.roomId)).not.toBeNull();
    expect(await Message.countDocuments({ roomId: mongoResult.roomId })).toBe(4);

    const ephResult = await runLoadTest({
      baseUrl,
      numClients: 2,
      msgsPerClient: 1,
      mode: 'ephemeral',
      keepData: true,
      runId: 1700000000006,
      logger: silentLogger,
    });

    expect(ephResult.cleanup.skipped).toBe(true);
    expect(await redis.exists(`ephemeral:room:${ephResult.roomId}`)).toBe(1);
    expect(await redis.llen(`ephemeral:msgs:${ephResult.roomId}`)).toBe(2);

    // Load-test users exist in MongoDB with expected naming pattern
    const allUsernames = (await User.find().lean()).map((u) => u.username);
    expect(allUsernames).toEqual(
      expect.arrayContaining([
        'loadhost_1700000000005',
        'load_1700000000005_0',
        'load_1700000000005_1',
        'loadhost_1700000000006',
        'load_1700000000006_0',
        'load_1700000000006_1',
      ])
    );

    // Direct Messages list (/api/users) hides all load-test users
    const dmListRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(dmListRes.status).toBe(200);
    expect(dmListRes.body.data.users.map((u) => u.username)).toEqual([loader.user.username]);

    // Searching with ?q=load still hides load-test users while returning normal users
    const searchRes = await request(app)
      .get('/api/users?q=load')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.users.map((u) => u.username)).toEqual([loader.user.username]);
  });

  it('enforces creator-only ephemeral room deletion and self-only user deletion', async () => {
    const alice = await registerUser('alice_own', 'alice_own@example.com');
    const bob = await registerUser('bob_other', 'bob_other@example.com');

    const ephRes = await request(app)
      .post('/api/ephemeral')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'alice-eph', ttlMinutes: 3 });
    const ephRoomId = ephRes.body.data.room._id;

    await request(app)
      .post(`/api/ephemeral/${ephRoomId}/invite`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ targetUserId: bob.user.id });

    // Non-creator cannot delete ephemeral room
    const forbiddenDel = await request(app)
      .delete(`/api/ephemeral/${ephRoomId}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(forbiddenDel.status).toBe(403);

    // Creator can delete ephemeral room
    const allowedDel = await request(app)
      .delete(`/api/ephemeral/${ephRoomId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(allowedDel.status).toBe(200);
    expect(await redis.exists(`ephemeral:room:${ephRoomId}`)).toBe(0);

    // Bob deletes only his own account; Alice remains untouched
    const selfDel = await request(app)
      .delete('/api/users/me')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(selfDel.status).toBe(200);
    expect(await User.findById(bob.user.id)).toBeNull();
    expect(await User.findById(alice.user.id)).not.toBeNull();
  });
});
