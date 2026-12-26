const crypto = require('crypto');
const Room = require('../models/Room');
const Message = require('../models/Message');
const User = require('../models/User');
const AppError = require('../utils/AppError');

let cacheRedis = null;
const MEMBER_CACHE_TTL_SEC = 3600;

const setCacheRedis = (redis) => {
  cacheRedis = redis;
};

const memberCacheKey = (roomId) => `room:members:${roomId}`;
const createInviteCode = () => crypto.randomBytes(5).toString('hex').toUpperCase();
const hashInviteCode = (code) => crypto.createHash('sha256').update(code).digest('hex');

const warmMemberCache = async (roomId, memberIds) => {
  if (!cacheRedis || !memberIds.length) return;
  const key = memberCacheKey(roomId);
  try {
    await cacheRedis.sadd(key, ...memberIds.map((id) => id.toString()));
    await cacheRedis.expire(key, MEMBER_CACHE_TTL_SEC);
  } catch {
    // Redis is an optimization; MongoDB remains authoritative.
  }
};

const createRoom = async (userId, { name, type = 'public' }) => {
  const inviteCode = type === 'private' ? createInviteCode() : null;
  const room = await Room.create({
    name,
    type,
    ...(inviteCode ? { inviteCodeHash: hashInviteCode(inviteCode) } : {}),
    createdBy: userId,
    members: [{ userId, role: 'admin' }],
  });
  await warmMemberCache(room._id.toString(), [userId]);
  const roomObj = room.toObject();
  delete roomObj.inviteCodeHash;
  return { room: roomObj, inviteCode };
};

const createPublicRoom = async (userId, payload) => {
  const result = await createRoom(userId, { ...payload, type: 'public' });
  return result.room;
};

const listPublicRooms = async () => {
  return Room.find({ type: 'public' })
    .select('name type createdBy lastMessageAt members createdAt')
    .sort({ lastMessageAt: -1 })
    .limit(50)
    .lean();
};

const listMyRooms = async (userId) => {
  return Room.find({ 'members.userId': userId })
    .populate('members.userId', 'username lastSeenAt')
    .sort({ lastMessageAt: -1 })
    .lean();
};

const getOrCreateDm = async (userId, targetUserId) => {
  if (userId === targetUserId) {
    throw new AppError('Cannot create DM with yourself', 400, 'INVALID_DM_TARGET');
  }

  const target = await User.findById(targetUserId).select('_id');
  if (!target) {
    throw new AppError('Target user not found', 404, 'USER_NOT_FOUND');
  }

  const dmKey = [userId, targetUserId].sort().join('_');

  const room = await Room.findOneAndUpdate(
    { dmKey },
    {
      $setOnInsert: {
        type: 'dm',
        dmKey,
        createdBy: userId,
        members: [
          { userId, role: 'member' },
          { userId: targetUserId, role: 'member' },
        ],
      },
    },
    { upsert: true, new: true }
  ).populate('members.userId', 'username lastSeenAt');

  return room;
};

const joinRoom = async (userId, roomId) => {
  const room = await Room.findById(roomId);
  if (!room) throw new AppError('Room not found', 404, 'ROOM_NOT_FOUND');
  if (room.type !== 'public') {
    throw new AppError('Cannot join a private DM room', 403, 'FORBIDDEN');
  }

  const alreadyMember = room.members.some((m) => m.userId.toString() === userId);
  if (!alreadyMember) {
    room.members.push({ userId, role: 'member' });
    await room.save();
  }
  await warmMemberCache(roomId, [userId]);
  return room;
};

const joinPrivateRoom = async (userId, code) => {
  const room = await Room.findOne({
    type: 'private',
    inviteCodeHash: hashInviteCode(code),
  }).select('+inviteCodeHash');
  if (!room) throw new AppError('Invalid private room code', 404, 'INVALID_ROOM_CODE');

  const alreadyMember = room.members.some((m) => m.userId.toString() === userId);
  if (!alreadyMember) {
    room.members.push({ userId, role: 'member' });
    await room.save();
  }
  await warmMemberCache(room._id.toString(), room.members.map((m) => m.userId));
  const roomObj = room.toObject();
  delete roomObj.inviteCodeHash;
  return roomObj;
};

const regenerateInviteCode = async (userId, roomId) => {
  const room = await Room.findById(roomId);
  if (!room) throw new AppError('Room not found', 404, 'ROOM_NOT_FOUND');
  if (room.type !== 'private') {
    throw new AppError('Invite codes are only available for private rooms', 400, 'INVALID_ROOM_TYPE');
  }
  if (room.createdBy.toString() !== userId) {
    throw new AppError('Only the room owner can generate an invite code', 403, 'FORBIDDEN');
  }

  const inviteCode = createInviteCode();
  room.inviteCodeHash = hashInviteCode(inviteCode);
  await room.save();
  return { inviteCode };
};

const leaveRoom = async (userId, roomId) => {
  const room = await Room.findById(roomId);
  if (!room) throw new AppError('Room not found', 404, 'ROOM_NOT_FOUND');
  if (room.type !== 'public') {
    throw new AppError('Cannot leave a DM room', 400, 'INVALID_OPERATION');
  }

  room.members = room.members.filter((m) => m.userId.toString() !== userId);
  await room.save();
  if (cacheRedis) {
    await cacheRedis.srem(memberCacheKey(roomId), userId.toString());
  }
  return room;
};

const deletePublicRoom = async (userId, roomId) => {
  const room = await Room.findById(roomId);
  if (!room) throw new AppError('Room not found', 404, 'ROOM_NOT_FOUND');
  if (room.type !== 'public') {
    throw new AppError('Only public rooms can be deleted', 400, 'INVALID_ROOM_TYPE');
  }
  if (room.createdBy.toString() !== userId) {
    throw new AppError('Only the room creator can delete this room', 403, 'FORBIDDEN');
  }

  // Remove the room and membership cache before deleting messages so no new messages can be written.
  await Room.deleteOne({ _id: room._id });
  if (cacheRedis) {
    try {
      await cacheRedis.del(memberCacheKey(roomId));
    } catch {
      // Redis is an optimization; MongoDB remains authoritative.
    }
  }

  const { deletedCount = 0 } = await Message.deleteMany({ roomId: room._id });

  return {
    roomId: room._id.toString(),
    roomName: room.name,
    deletedMessagesCount: deletedCount,
  };
};

const removeUserFromAllRooms = async (userId) => {
  const rooms = await Room.find({ 'members.userId': userId }).select('_id').lean();
  if (!rooms.length) return 0;

  await Room.updateMany({ 'members.userId': userId }, { $pull: { members: { userId } } });

  if (cacheRedis) {
    try {
      const pipeline = cacheRedis.pipeline();
      for (const r of rooms) {
        pipeline.srem(memberCacheKey(r._id.toString()), userId.toString());
      }
      await pipeline.exec();
    } catch {
      // Redis is an optimization; MongoDB remains authoritative.
    }
  }

  return rooms.length;
};

const assertMember = async (userId, roomId) => {
  if (cacheRedis) {
    try {
      const cached = await cacheRedis.sismember(memberCacheKey(roomId), userId.toString());
      if (cached === 1) return { _id: roomId };
    } catch {
      // Fall through to the durable MongoDB membership check.
    }
  }

  const room = await Room.findOne({ _id: roomId, 'members.userId': userId }).select('_id members');
  if (!room) {
    throw new AppError('Not a member of this room', 403, 'NOT_ROOM_MEMBER');
  }

  await warmMemberCache(
    roomId,
    room.members.map((m) => m.userId)
  );
  return room;
};

module.exports = {
  setCacheRedis,
  createRoom,
  createPublicRoom,
  listPublicRooms,
  listMyRooms,
  getOrCreateDm,
  joinRoom,
  joinPrivateRoom,
  regenerateInviteCode,
  leaveRoom,
  deletePublicRoom,
  removeUserFromAllRooms,
  assertMember,
};
