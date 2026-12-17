const http = require('http');
const { io: Client } = require('socket.io-client');
const request = require('supertest');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');

describe('Ephemeral Private Rooms (Redis TTL)', () => {
  let server;
  let io;
  let port;
  let redis;

  beforeAll((done) => {
    redis = new RedisMock();
    server = http.createServer(app);
    io = initSocket(server, { redisClient: redis });
    app.set('io', io);
    server.listen(0, () => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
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

  it('creates an ephemeral room (3/5/10m), invites a user, sends/dedups via Redis, and expires cleanly', async () => {
    const alice = await registerUser('alice_eph', 'alice_eph@example.com');
    const bob = await registerUser('bob_eph', 'bob_eph@example.com');

    // Invalid TTL rejected
    const badRes = await request(app)
      .post('/api/ephemeral')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'bad-ttl', ttlMinutes: 7 });
    expect(badRes.status).toBe(400);

    // Create 3-minute ephemeral room
    const createRes = await request(app)
      .post('/api/ephemeral')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'secret-3m', ttlMinutes: 3 });
    expect(createRes.status).toBe(201);
    const room = createRes.body.data.room;
    expect(room.ttlMinutes).toBe(3);
    expect(room.inviteCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(room.expiresAt).toBeGreaterThan(Date.now());

    // Carol joins using the invite code
    const carol = await registerUser('carol_eph', 'carol_eph@example.com');
    const joinRes = await request(app)
      .post('/api/ephemeral/join')
      .set('Authorization', `Bearer ${carol.accessToken}`)
      .send({ code: room.inviteCode.toLowerCase() });
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.data.room._id).toBe(room._id);

    // Invite Bob
    const invRes = await request(app)
      .post(`/api/ephemeral/${room._id}/invite`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ targetUserId: bob.user.id });
    expect(invRes.status).toBe(200);

    const clientA = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { token: alice.accessToken },
    });
    const clientB = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { token: bob.accessToken },
    });

    await Promise.all([
      new Promise((r) => clientA.on('connect', r)),
      new Promise((r) => clientB.on('connect', r)),
    ]);

    await new Promise((r) => clientB.emit('ephemeral:join', { roomId: room._id }, r));

    const msgPromise = new Promise((resolve) => {
      clientB.once('ephemeral:new', ({ message }) => resolve(message));
    });

    const ack1 = await new Promise((resolve) => {
      clientA.emit(
        'ephemeral:send',
        { roomId: room._id, content: 'Burn after reading', clientMsgId: 'eph-1' },
        resolve
      );
    });
    expect(ack1.ok).toBe(true);
    expect(ack1.deduped).toBe(false);

    const received = await msgPromise;
    expect(received.content).toBe('Burn after reading');

    // Deduplication
    const ack2 = await new Promise((resolve) => {
      clientA.emit(
        'ephemeral:send',
        { roomId: room._id, content: 'Burn after reading', clientMsgId: 'eph-1' },
        resolve
      );
    });
    expect(ack2.ok).toBe(true);
    expect(ack2.deduped).toBe(true);
    expect(ack2.message._id).toBe(ack1.message._id);

    // Fetch via REST
    const histRes = await request(app)
      .get(`/api/ephemeral/${room._id}/messages`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.messages).toHaveLength(1);

    // Simulate expiry by setting expiresAt in the past
    await redis.hset(`ephemeral:room:${room._id}`, 'expiresAt', String(Date.now() - 1000));
    const expiredRes = await request(app)
      .get(`/api/ephemeral/${room._id}/messages`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(expiredRes.status).toBe(404);
    expect(expiredRes.body.error.code).toBe('ROOM_EXPIRED');

    clientA.close();
    clientB.close();
  });
});
