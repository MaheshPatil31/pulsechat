const http = require('http');
const { io: Client } = require('socket.io-client');
const request = require('supertest');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');
const Room = require('../../src/models/Room');
const Message = require('../../src/models/Message');
const roomService = require('../../src/services/room.service');
const messageService = require('../../src/services/message.service');

describe('Rooms API (/api/rooms)', () => {
  const registerUser = async (username, email) => {
    const res = await request(app).post('/api/auth/register').send({
      username,
      email,
      password: 'password123',
    });
    return res.body.data;
  };

  it('creates, lists, joins, and leaves a public room', async () => {
    const alice = await registerUser('alice_r', 'alice_r@example.com');
    const bob = await registerUser('bob_r', 'bob_r@example.com');

    const createRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'general' });
    expect(createRes.status).toBe(201);
    const roomId = createRes.body.data.room._id;

    const publicRes = await request(app)
      .get('/api/rooms/public')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.rooms).toHaveLength(1);

    const joinRes = await request(app)
      .post(`/api/rooms/${roomId}/join`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.data.room.members).toHaveLength(2);

    const leaveRes = await request(app)
      .post(`/api/rooms/${roomId}/leave`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(leaveRes.status).toBe(200);
    expect(leaveRes.body.data.room.members).toHaveLength(1);
  });

  it('creates an idempotent 1:1 DM room regardless of who initiates', async () => {
    const alice = await registerUser('alice_dm', 'alice_dm@example.com');
    const bob = await registerUser('bob_dm', 'bob_dm@example.com');

    const dm1 = await request(app)
      .post('/api/rooms/dm')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ targetUserId: bob.user.id });
    expect(dm1.status).toBe(200);
    expect(dm1.body.data.room.type).toBe('dm');

    const dm2 = await request(app)
      .post('/api/rooms/dm')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ targetUserId: alice.user.id });
    expect(dm2.status).toBe(200);
    expect(dm2.body.data.room._id).toBe(dm1.body.data.room._id);
  });

  it('protects private rooms with an invite code', async () => {
    const alice = await registerUser('alice_private', 'alice_private@example.com');
    const bob = await registerUser('bob_private', 'bob_private@example.com');

    const createRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'secret', type: 'private' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.inviteCode).toMatch(/^[A-F0-9]{10}$/);
    expect(createRes.body.data.room.type).toBe('private');

    const roomId = createRes.body.data.room._id;
    const ownerCodeRes = await request(app)
      .post(`/api/rooms/${roomId}/invite-code`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(ownerCodeRes.status).toBe(200);
    expect(ownerCodeRes.body.data.inviteCode).toMatch(/^[A-F0-9]{10}$/);

    const nonOwnerCodeRes = await request(app)
      .post(`/api/rooms/${roomId}/invite-code`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(nonOwnerCodeRes.status).toBe(403);

    const publicRes = await request(app)
      .get('/api/rooms/public')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(publicRes.body.data.rooms).toHaveLength(0);

    const blockedRes = await request(app)
      .get(`/api/rooms/${roomId}/messages`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(blockedRes.status).toBe(403);

    const invalidRes = await request(app)
      .post('/api/rooms/join-private')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ code: 'WRONGCODE' });
    expect(invalidRes.status).toBe(404);

    const joinRes = await request(app)
      .post('/api/rooms/join-private')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ code: ownerCodeRes.body.data.inviteCode });
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.data.room._id).toBe(roomId);
    expect(joinRes.body.data.room.members).toHaveLength(2);
  });

  it('allows only the creator to delete a public room along with all messages inside it', async () => {
    const redis = new RedisMock();
    await redis.flushall();
    roomService.setCacheRedis(redis);
    messageService.setCacheRedis(redis);

    const server = http.createServer(app);
    const io = initSocket(server, { redisClient: redis });
    app.set('io', io);
    await new Promise((resolve) => server.listen(0, resolve));
    const { port } = server.address();

    let clientB;
    try {
      const alice = await registerUser('alice_del', 'alice_del@example.com');
      const bob = await registerUser('bob_del', 'bob_del@example.com');

      const createRes = await request(app)
        .post('/api/rooms')
        .set('Authorization', `Bearer ${alice.accessToken}`)
        .send({ name: 'deletable-room', type: 'public' });
      expect(createRes.status).toBe(201);
      const roomId = createRes.body.data.room._id;

      await request(app)
        .post(`/api/rooms/${roomId}/join`)
        .set('Authorization', `Bearer ${bob.accessToken}`);

      await request(app)
        .post(`/api/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${alice.accessToken}`)
        .send({ content: 'hello from alice' });
      await request(app)
        .post(`/api/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${bob.accessToken}`)
        .send({ content: 'hello from bob' });

      expect(await Message.countDocuments({ roomId })).toBe(2);

      // Non-creator cannot delete the public room
      const nonOwnerRes = await request(app)
        .delete(`/api/rooms/${roomId}`)
        .set('Authorization', `Bearer ${bob.accessToken}`);
      expect(nonOwnerRes.status).toBe(403);
      expect(await Room.findById(roomId)).not.toBeNull();
      expect(await Message.countDocuments({ roomId })).toBe(2);

      // Connect Bob over Socket.IO to verify realtime deletion event
      clientB = Client(`http://localhost:${port}`, {
        transports: ['websocket'],
        auth: { token: bob.accessToken },
      });
      await new Promise((resolve) => clientB.on('connect', resolve));
      const deletedEventPromise = new Promise((resolve) => {
        clientB.once('room:deleted', resolve);
      });

      // Creator deletes the public room
      const deleteRes = await request(app)
        .delete(`/api/rooms/${roomId}`)
        .set('Authorization', `Bearer ${alice.accessToken}`);
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.data).toMatchObject({
        roomId,
        roomName: 'deletable-room',
        deletedMessagesCount: 2,
      });

      const deletedEvent = await deletedEventPromise;
      expect(deletedEvent).toMatchObject({
        roomId,
        roomName: 'deletable-room',
        deletedBy: alice.user.id,
      });

      // Room, messages, and Redis caches are all cleared
      expect(await Room.findById(roomId)).toBeNull();
      expect(await Message.countDocuments({ roomId })).toBe(0);
      expect(await redis.exists(`room:members:${roomId}`)).toBe(0);
      expect(await redis.exists(`room:messages:${roomId}`)).toBe(0);

      // Deleting again returns 404
      const secondDeleteRes = await request(app)
        .delete(`/api/rooms/${roomId}`)
        .set('Authorization', `Bearer ${alice.accessToken}`);
      expect(secondDeleteRes.status).toBe(404);
    } finally {
      clientB?.close();
      app.set('io', null);
      io.close();
      await new Promise((resolve) => server.close(resolve));
      roomService.setCacheRedis(null);
      messageService.setCacheRedis(null);
    }
  });

  it('rejects deleting private rooms and DM rooms even by their creator', async () => {
    const alice = await registerUser('alice_nodel', 'alice_nodel@example.com');
    const bob = await registerUser('bob_nodel', 'bob_nodel@example.com');

    const privateRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'keep-private', type: 'private' });
    const privateRoomId = privateRes.body.data.room._id;

    await request(app)
      .post(`/api/rooms/${privateRoomId}/messages`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ content: 'private msg' });

    const delPrivateRes = await request(app)
      .delete(`/api/rooms/${privateRoomId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(delPrivateRes.status).toBe(400);
    expect(await Room.findById(privateRoomId)).not.toBeNull();
    expect(await Message.countDocuments({ roomId: privateRoomId })).toBe(1);

    const dmRes = await request(app)
      .post('/api/rooms/dm')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ targetUserId: bob.user.id });
    const dmRoomId = dmRes.body.data.room._id;

    const delDmRes = await request(app)
      .delete(`/api/rooms/${dmRoomId}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(delDmRes.status).toBe(400);
    expect(await Room.findById(dmRoomId)).not.toBeNull();
  });
});
