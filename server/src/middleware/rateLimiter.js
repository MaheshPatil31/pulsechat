const AppError = require('../utils/AppError');

const createRateLimiter = (redis, { windowMs = 10000, max = 20 } = {}) => {
  const check = async (key) => {
    const redisKey = `ratelimit:${key}`;
    const count = await redis.incr(redisKey);
    if (count === 1) {
      await redis.pexpire(redisKey, windowMs);
    }
    return count <= max;
  };

  const middleware = (prefix = 'http') => async (req, _res, next) => {
    try {
      const id = req.user?.id || req.ip;
      const allowed = await check(`${prefix}:${id}`);
      if (!allowed) {
        return next(new AppError('Too many requests, slow down', 429, 'RATE_LIMITED'));
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };

  return { check, middleware };
};

module.exports = createRateLimiter;
