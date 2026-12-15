const http = require('http');
const { io: Client } = require('socket.io-client');
const request = require('supertest');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');

describe('Presence, Typing, Unreads, Delivery/Read Receipts & Rate Limit', () => {
  let server;
  let io;
  let port;
  let redis;

  beforeAll((done) => {
    redis = new RedisMock();
    server = http.createServer(app);
    io = initSocket(server, { redisClient: redis });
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

  it('tracks presence, typing, unread counts, and delivered/read receipts', async () => {
    const alice = await registerUser('alice_p', 'alice_p@example.com');
    const bob = await registerUser('bob_p', 'bob_p@example.com');

    const roomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'presence-room' });
    const roomId = roomRes.body.data.room._id;

    await request(app)
      .post(`/api/rooms/${roomId}/join`)
      .set('Authorization', `Bearer ${bob.accessToken}`);

    const clientA = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { token: alice.accessToken },
    });
    await new Promise((r) => clientA.on('connect', r));

    // Bob comes online -> Alice gets presence:update
    const onlinePromise = new Promise((resolve) => {
      clientA.once('presence:update', (data) => resolve(data));
    });
    const clientB = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { token: bob.accessToken },
    });
    await new Promise((r) => clientB.on('connect', r));
    const presenceOnline = await onlinePromise;
    expect(presenceOnline.userId).toBe(bob.user.id);
    expect(presenceOnline.status).toBe('online');

    // Typing indicator
    const typingPromise = new Promise((resolve) => {
      clientA.once('typing:update', (data) => resolve(data));
    });
    clientB.emit('typing:start', { roomId });
    const typingEvt = await typingPromise;
    expect(typingEvt).toMatchObject({ roomId, userId: bob.user.id, isTyping: true });

    // Alice sends a message -> Bob marks delivered & read -> Alice receives status updates
    const msgAck = await new Promise((resolve) => {
      clientA.emit('message:send', { roomId, content: 'Receipt test' }, resolve);
    });
    const msgId = msgAck.message._id;

    // Check Bob's unread count via GET /api/rooms
    const myRoomsBefore = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(myRoomsBefore.body.data.rooms[0].unreadCount).toBe(1);

    const deliveredPromise = new Promise((resolve) => {
      clientA.once('message:status', (data) => resolve(data));
    });
    clientB.emit('message:delivered', { roomId, messageIds: [msgId] });
    const deliveredEvt = await deliveredPromise;
    expect(deliveredEvt.status).toBe('delivered');
    expect(deliveredEvt.messageIds).toContain(msgId);

    const readPromise = new Promise((resolve) => {
      clientA.once('message:status', (data) => resolve(data));
    });
    clientB.emit('message:read', { roomId, upToMessageId: msgId });
    const readEvt = await readPromise;
    expect(readEvt.status).toBe('read');

    const myRoomsAfter = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(myRoomsAfter.body.data.rooms[0].unreadCount).toBe(0);

    // Bob disconnects -> Alice gets offline presence
    const offlinePromise = new Promise((resolve) => {
      clientA.once('presence:update', (data) => resolve(data));
    });
    clientB.close();
    const presenceOffline = await offlinePromise;
    expect(presenceOffline.userId).toBe(bob.user.id);
    expect(presenceOffline.status).toBe('offline');

    clientA.close();
  });

  it('rate-limits excessive message sends per user', async () => {
    const carol = await registerUser('carol_rl', 'carol_rl@example.com');
    const roomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${carol.accessToken}`)
      .send({ name: 'rl-room' });
    const roomId = roomRes.body.data.room._id;

    const client = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: { token: carol.accessToken },
    });
    await new Promise((r) => client.on('connect', r));

    const results = [];
    for (let i = 0; i < 22; i += 1) {
      const ack = await new Promise((resolve) => {
        client.emit('message:send', { roomId, content: `spam ${i}` }, resolve);
      });
      results.push(ack);
    }

    const rateLimited = results.filter((r) => !r.ok && r.error?.code === 'RATE_LIMITED');
    expect(rateLimited.length).toBeGreaterThanOrEqual(2);

    client.close();
  });
});
