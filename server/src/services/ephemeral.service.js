const crypto = require('crypto');
const AppError = require('../utils/AppError');

const MAX_MESSAGES_PER_ROOM = 500;

let redis = null;
const setRedis = (client) => {
  redis = client;
};

const getRedis = () => {
  if (!redis) {
    throw new AppError('Redis not initialized for ephemeral chat', 500, 'REDIS_UNAVAILABLE');
  }
  return redis;
};

const roomKey = (roomId) => `ephemeral:room:${roomId}`;
const membersKey = (roomId) => `ephemeral:members:${roomId}`;
const msgsKey = (roomId) => `ephemeral:msgs:${roomId}`;
const userRoomsKey = (userId) => `ephemeral:user_rooms:${userId}`;
const dedupKey = (roomId, clientMsgId) => `ephemeral:dedup:${roomId}:${clientMsgId}`;

const createRoom = async (userId, { name, ttlMinutes, memberIds = [] }) => {
  const r = getRedis();
  const roomId = crypto.randomBytes(12).toString('hex');
  const now = Date.now();
  const expiresAt = now + ttlMinutes * 60 * 1000;
  const expireAtSec = Math.floor(expiresAt / 1000);

  const uniqueMembers = [...new Set([userId, ...memberIds])];

  const pipeline = r.pipeline();
  pipeline.hset(roomKey(roomId), {
    _id: roomId,
    name,
    type: 'ephemeral',
    createdBy: userId,
    ttlMinutes: String(ttlMinutes),
    expiresAt: String(expiresAt),
  });
  pipeline.expireat(roomKey(roomId), expireAtSec);
  pipeline.sadd(membersKey(roomId), ...uniqueMembers);
  pipeline.expireat(membersKey(roomId), expireAtSec);
  for (const mId of uniqueMembers) {
    pipeline.sadd(userRoomsKey(mId), roomId);
  }
  await pipeline.exec();

  return {
    _id: roomId,
    name,
    type: 'ephemeral',
    createdBy: userId,
    ttlMinutes,
    expiresAt,
    members: uniqueMembers,
  };
};

const listMyRooms = async (userId) => {
  const r = getRedis();
  const roomIds = await r.smembers(userRoomsKey(userId));
  if (!roomIds.length) return [];

  const rooms = [];
  const expiredIds = [];

  for (const id of roomIds) {
    const data = await r.hgetall(roomKey(id));
    if (!data || !data._id || Number(data.expiresAt) <= Date.now()) {
      expiredIds.push(id);
    } else {
      rooms.push({
        _id: data._id,
        name: data.name,
        type: 'ephemeral',
        createdBy: data.createdBy,
        ttlMinutes: Number(data.ttlMinutes),
        expiresAt: Number(data.expiresAt),
      });
    }
  }

  if (expiredIds.length) {
    await r.srem(userRoomsKey(userId), ...expiredIds);
  }

  return rooms.sort((a, b) => a.expiresAt - b.expiresAt);
};

const assertMember = async (userId, roomId) => {
  const r = getRedis();
  const data = await r.hgetall(roomKey(roomId));
  if (!data || !data._id || Number(data.expiresAt) <= Date.now()) {
    throw new AppError('Ephemeral room expired or not found', 404, 'ROOM_EXPIRED');
  }

  const isMember = await r.sismember(membersKey(roomId), userId);
  if (isMember !== 1) {
    throw new AppError('Not a member of this ephemeral room', 403, 'NOT_ROOM_MEMBER');
  }

  return {
    _id: data._id,
    name: data.name,
    type: 'ephemeral',
    ttlMinutes: Number(data.ttlMinutes),
    expiresAt: Number(data.expiresAt),
  };
};

const inviteMember = async (userId, roomId, targetUserId) => {
  const room = await assertMember(userId, roomId);
  const r = getRedis();
  const expireAtSec = Math.floor(room.expiresAt / 1000);

  await r.sadd(membersKey(roomId), targetUserId);
  await r.expireat(membersKey(roomId), expireAtSec);
  await r.sadd(userRoomsKey(targetUserId), roomId);

  return room;
};

const createMessage = async ({ roomId, senderId, senderUsername, content, clientMsgId }) => {
  const room = await assertMember(senderId, roomId);
  const r = getRedis();
  const remainingSec = Math.max(1, Math.ceil((room.expiresAt - Date.now()) / 1000));

  const message = {
    _id: `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    roomId,
    senderId: { _id: senderId, username: senderUsername },
    content,
    ...(clientMsgId ? { clientMsgId } : {}),
    createdAt: new Date().toISOString(),
  };

  if (clientMsgId) {
    const dKey = dedupKey(roomId, clientMsgId);
    const acquired = await r.set(dKey, JSON.stringify(message), 'EX', remainingSec, 'NX');
    if (!acquired) {
      const existingRaw = await r.get(dKey);
      if (existingRaw) {
        return { message: JSON.parse(existingRaw), deduped: true };
      }
    }
  }

  const mKey = msgsKey(roomId);
  const expireAtSec = Math.floor(room.expiresAt / 1000);
  const pipeline = r.pipeline();
  pipeline.rpush(mKey, JSON.stringify(message));
  pipeline.ltrim(mKey, -MAX_MESSAGES_PER_ROOM, -1);
  pipeline.expireat(mKey, expireAtSec);
  await pipeline.exec();

  return { message, deduped: false };
};

const getMessages = async (userId, roomId) => {
  const room = await assertMember(userId, roomId);
  const r = getRedis();
  const raw = await r.lrange(msgsKey(roomId), 0, -1);
  const messages = raw.map((item) => JSON.parse(item));
  return {
    messages,
    expiresAt: room.expiresAt,
  };
};

module.exports = {
  setRedis,
  createRoom,
  listMyRooms,
  assertMember,
  inviteMember,
  createMessage,
  getMessages,
};
