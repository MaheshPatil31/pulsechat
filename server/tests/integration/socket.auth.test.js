const http = require('http');
const { io: Client } = require('socket.io-client');
const request = require('supertest');
const app = require('../../src/app');
const initSocket = require('../../src/sockets');

describe('Socket.IO JWT Handshake', () => {
  let server;
  let port;

  beforeAll((done) => {
    server = http.createServer(app);
    initSocket(server);
    server.listen(0, () => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  it('rejects connection without token', (done) => {
    const client = Client(`http://localhost:${port}`, {
      transports: ['websocket'],
    });
    client.on('connect_error', (err) => {
      expect(err.message).toMatch(/UNAUTHORIZED/);
      client.close();
      done();
    });
  });

  it('accepts connection with valid accessToken', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'sockuser',
      email: 'sock@example.com',
      password: 'password123',
    });

    await new Promise((resolve, reject) => {
      const client = Client(`http://localhost:${port}`, {
        transports: ['websocket'],
        auth: { token: reg.body.data.accessToken },
      });
      client.on('connect', () => {
        expect(client.connected).toBe(true);
        client.close();
        resolve();
      });
      client.on('connect_error', reject);
    });
  });
});
