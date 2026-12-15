const request = require('supertest');
const app = require('../../src/app');

describe('Auth API (/api/auth)', () => {
  const userPayload = {
    username: 'alice_dev',
    email: 'alice@example.com',
    password: 'password123',
  };

  it('registers a user, returns tokens, and allows /me', async () => {
    const res = await request(app).post('/api/auth/register').send(userPayload);
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.user.username).toBe('alice_dev');
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.refreshToken).toBeTruthy();

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('alice@example.com');
  });

  it('rejects duplicate email/username on register', async () => {
    await request(app).post('/api/auth/register').send(userPayload);
    const dup = await request(app).post('/api/auth/register').send(userPayload);
    expect(dup.status).toBe(409);
    expect(dup.body.ok).toBe(false);
  });

  it('logs in with valid credentials and rejects bad password', async () => {
    await request(app).post('/api/auth/register').send(userPayload);

    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email: userPayload.email, password: 'wrong' });
    expect(bad.status).toBe(401);

    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: userPayload.email, password: userPayload.password });
    expect(ok.status).toBe(200);
    expect(ok.body.data.accessToken).toBeTruthy();
  });

  it('rotates refresh token and detects reuse', async () => {
    const reg = await request(app).post('/api/auth/register').send(userPayload);
    const oldRefresh = reg.body.data.refreshToken;

    const ref1 = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: oldRefresh });
    expect(ref1.status).toBe(200);
    expect(ref1.body.data.refreshToken).toBeTruthy();
    expect(ref1.body.data.refreshToken).not.toBe(oldRefresh);

    // Reusing old refresh token must fail and revoke active sessions
    const reuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: oldRefresh });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Even the previously valid rotated token should now be revoked
    const afterReuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: ref1.body.data.refreshToken });
    expect(afterReuse.status).toBe(401);
  });

  it('logs out and invalidates refresh token', async () => {
    const reg = await request(app).post('/api/auth/register').send(userPayload);
    const { accessToken, refreshToken } = reg.body.data;

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(logoutRes.status).toBe(200);

    const refRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken });
    expect(refRes.status).toBe(401);
  });

  it('blocks protected route without valid JWT', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});
