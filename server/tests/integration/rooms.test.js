const request = require('supertest');
const app = require('../../src/app');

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
});
