const http = require('http');
const { io: Client } = require('socket.io-client');
const { createAdapter } = require('@socket.io/redis-adapter');
const RedisMock = require('ioredis-mock');
const request = require('supertest');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');

describe('Horizontal Scaling via Redis Adapter', () => {
  let server1;
  let server2;
  let io1;
  let io2;
  let port1;
  let port2;

  beforeAll((done) => {
    const pub1 = new RedisMock();
    const sub1 = pub1.duplicate();
    const pub2 = new RedisMock();
    const sub2 = pub2.duplicate();

    server1 = http.createServer(app);
    server2 = http.createServer(app);

    io1 = initSocket(server1, { adapter: createAdapter(pub1, sub1), redisClient: pub1 });
    io2 = initSocket(server2, { adapter: createAdapter(pub2, sub2), redisClient: pub2 });

    server1.listen(0, () => {
      port1 = server1.address().port;
      server2.listen(0, () => {
        port2 = server2.address().port;
        done();
      });
    });
  });

  afterAll((done) => {
    io1?.close(() => io2?.close(done));
  });

  it('routes messages across two separate Socket.IO server instances', async () => {
    const regA = await request(app).post('/api/auth/register').send({
      username: 'inst1_user',
      email: 'inst1@example.com',
      password: 'password123',
    });
    const regB = await request(app).post('/api/auth/register').send({
      username: 'inst2_user',
      email: 'inst2@example.com',
      password: 'password123',
    });

    const roomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${regA.body.data.accessToken}`)
      .send({ name: 'scaled-room' });
    const roomId = roomRes.body.data.room._id;

    await request(app)
      .post(`/api/rooms/${roomId}/join`)
      .set('Authorization', `Bearer ${regB.body.data.accessToken}`);

    const clientOn1 = Client(`http://localhost:${port1}`, {
      transports: ['websocket'],
      auth: { token: regA.body.data.accessToken },
    });
    const clientOn2 = Client(`http://localhost:${port2}`, {
      transports: ['websocket'],
      auth: { token: regB.body.data.accessToken },
    });

    await Promise.all([
      new Promise((r) => clientOn1.on('connect', r)),
      new Promise((r) => clientOn2.on('connect', r)),
    ]);

    await new Promise((r) => clientOn2.emit('room:join', { roomId }, r));

    const crossInstancePromise = new Promise((resolve) => {
      clientOn2.once('message:new', ({ message }) => resolve(message));
    });

    const ack = await new Promise((resolve) => {
      clientOn1.emit('message:send', { roomId, content: 'Cross-instance hello!' }, resolve);
    });
    expect(ack.ok).toBe(true);

    const received = await crossInstancePromise;
    expect(received.content).toBe('Cross-instance hello!');

    clientOn1.close();
    clientOn2.close();
  });
});
