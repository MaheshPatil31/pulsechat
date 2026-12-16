const request = require('supertest');
const RedisMock = require('ioredis-mock');
const app = require('../../src/app');
const roomService = require('../../src/services/room.service');
const messageService = require('../../src/services/message.service');

describe('Message cache ordering', () => {
  beforeAll(async () => {
    const redis = new RedisMock();
    await redis.flushall();
    roomService.setCacheRedis(redis);
    messageService.setCacheRedis(redis);
  });

  afterAll(() => {
    roomService.setCacheRedis(null);
    messageService.setCacheRedis(null);
  });

  it('keeps the latest messages in order after the cache is warmed', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'cache_user',
      email: 'cache@example.com',
      password: 'password123',
    });
    const userId = reg.body.data.user.id;
    const { room } = await roomService.createRoom(userId, { name: 'cache-room' });
    const roomId = room._id.toString();

    const send = (i) =>
      messageService.createMessage({
        roomId,
        senderId: userId,
        senderUsername: 'cache_user',
        content: `m${i}`,
      });
    const read = async () => {
      const { messages } = await messageService.getMessages({ userId, roomId, limit: 30 });
      return messages.map((m) => m.content);
    };
    const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);

    for (let i = 1; i <= 40; i += 1) await send(i);
    await messageService.invalidateMessageCache(roomId);

    expect(await read()).toEqual(range(11, 40)); // from MongoDB, warms the cache
    await send(41);
    expect(await read()).toEqual(range(12, 41)); // from Redis
  });
});
