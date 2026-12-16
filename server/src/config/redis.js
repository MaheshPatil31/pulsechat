const Redis = require('ioredis');
const env = require('./env');

const createRedisClient = () => {
  if (env.NODE_ENV === 'test' && process.env.USE_REAL_REDIS_IN_TEST !== 'true') {
    const RedisMock = require('ioredis-mock');
    return new RedisMock();
  }
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    lazyConnect: true,
  });
};

module.exports = { createRedisClient };
