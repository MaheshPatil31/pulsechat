const User = require('../models/User');

class PresenceService {
  constructor(redis) {
    this.redis = redis;
  }

  _key(userId) {
    return `presence:sockets:${userId}`;
  }

  async userConnected(userId, socketId) {
    const key = this._key(userId);
    const prevCount = await this.redis.scard(key);
    await this.redis.sadd(key, socketId);
    await this.redis.expire(key, 60 * 60 * 24);
    return prevCount === 0;
  }

  async userDisconnected(userId, socketId) {
    const key = this._key(userId);
    await this.redis.srem(key, socketId);
    const remaining = await this.redis.scard(key);
    if (remaining === 0) {
      const lastSeenAt = new Date();
      await User.updateOne({ _id: userId }, { $set: { lastSeenAt } });
      return { becameOffline: true, lastSeenAt };
    }
    return { becameOffline: false, lastSeenAt: null };
  }

  async isOnline(userId) {
    const count = await this.redis.scard(this._key(userId));
    return count > 0;
  }

  async getOnlineMap(userIds) {
    const entries = await Promise.all(
      userIds.map(async (id) => [id.toString(), await this.isOnline(id.toString())])
    );
    return Object.fromEntries(entries);
  }
}

module.exports = PresenceService;
