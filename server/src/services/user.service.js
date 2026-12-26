const User = require('../models/User');
const AppError = require('../utils/AppError');
const roomService = require('./room.service');
const ephemeralService = require('./ephemeral.service');

const LOAD_TEST_USERNAME_REGEX = /^(?:loadhost_[a-z0-9-]+|load_[a-z0-9-]+_\d+)$/i;

let redisClient = null;

const setRedis = (client) => {
  redisClient = client;
};

const listUsers = async (currentUserId, rawQuery = '') => {
  const q = rawQuery.trim();
  const conditions = [
    { _id: { $ne: currentUserId } },
    { username: { $not: LOAD_TEST_USERNAME_REGEX } },
  ];
  if (q) {
    conditions.push({
      username: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
    });
  }

  const users = await User.find({ $and: conditions }).select('username lastSeenAt').limit(20).lean();
  return users.map((u) => ({
    id: u._id.toString(),
    username: u.username,
    lastSeenAt: u.lastSeenAt,
  }));
};

const deleteMyAccount = async (userId) => {
  const user = await User.findById(userId).select('_id');
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  const removedRoomMemberships = await roomService.removeUserFromAllRooms(userId);
  await ephemeralService.cleanupUser(userId);

  if (redisClient) {
    try {
      await redisClient.del(`presence:sockets:${userId}`, `ratelimit:msg:${userId}`);
    } catch {
      // Best-effort Redis cleanup
    }
  }

  await User.deleteOne({ _id: userId });

  return {
    userId: userId.toString(),
    removedRoomMemberships,
  };
};

module.exports = {
  LOAD_TEST_USERNAME_REGEX,
  setRedis,
  listUsers,
  deleteMyAccount,
};
