const http = require('http');
const { io: Client } = require('socket.io-client');
const request = require('supertest');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');

describe('Messaging & Cursor Pagination', () => {
  let server;
  let io;
  let port;

  beforeAll((done) => {
    server = http.createServer(app);
    io = initSocket(server);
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

  it('sends/receives real-time messages, deduplicates clientMsgId, and paginates with cursor', async () => {
    const alice = await registerUser('alice_m', 'alice_m@example.com');
    const bob = await registerUser('bob_m', 'bob_m@example.com');

    const roomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'chat-test' });
    const roomId = roomRes.body.data.room._id;

    await request(app)
      .post(`/api/rooms/${roomId}/join`)
      .set('Authorization', `Bearer ${bob.accessToken}`);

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
    await new Promise((r) => clientB.emit('room:join', { roomId }, r));

    const receivedPromise = new Promise((resolve) => {
      clientB.once('message:new', ({ message }) => resolve(message));
    });

    const ack1 = await new Promise((resolve) => {
      clientA.emit(
        'message:send',
        { roomId, content: 'Hello Bob!', clientMsgId: 'msg-uuid-1' },
        resolve
      );
    });
    expect(ack1.ok).toBe(true);
    expect(ack1.deduped).toBe(false);

    const received = await receivedPromise;
    expect(received.content).toBe('Hello Bob!');
    expect(received.senderId.username).toBe('alice_m');

    // Retry with same clientMsgId -> deduplicated
    const ack2 = await new Promise((resolve) => {
      clientA.emit(
        'message:send',
        { roomId, content: 'Hello Bob!', clientMsgId: 'msg-uuid-1' },
        resolve
      );
    });
    expect(ack2.ok).toBe(true);
    expect(ack2.deduped).toBe(true);
    expect(ack2.message._id).toBe(ack1.message._id);

    // Send 3 more messages via REST for pagination test
    for (let i = 2; i <= 4; i += 1) {
      await request(app)
        .post(`/api/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${alice.accessToken}`)
        .send({ content: `msg ${i}` });
    }

    const page1 = await request(app)
      .get(`/api/rooms/${roomId}/messages?limit=2`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.messages.map((m) => m.content)).toEqual(['msg 3', 'msg 4']);
    expect(page1.body.data.hasMore).toBe(true);

    const page2 = await request(app)
      .get(`/api/rooms/${roomId}/messages?limit=2&cursor=${page1.body.data.nextCursor}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.messages.map((m) => m.content)).toEqual(['Hello Bob!', 'msg 2']);
    expect(page2.body.data.hasMore).toBe(false);

    clientA.close();
    clientB.close();
  });
});
