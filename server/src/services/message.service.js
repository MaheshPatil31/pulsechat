const mongoose = require('mongoose');
const Message = require('../models/Message');
const Room = require('../models/Room');
const roomService = require('./room.service');

const createMessage = async ({
  roomId,
  senderId,
  senderUsername,
  content,
  clientMsgId,
  type = 'text',
}) => {
  await roomService.assertMember(senderId, roomId);

  try {
    const doc = await Message.create({
      roomId,
      senderId,
      content,
      ...(clientMsgId ? { clientMsgId } : {}),
      type,
      deliveredTo: [senderId],
      readBy: [{ userId: senderId, readAt: new Date() }],
    });

    // Fire-and-forget room activity update so it doesn't block the message ack
    Room.updateOne({ _id: roomId }, { $set: { lastMessageAt: doc.createdAt } }).catch((err) => {
      console.error('Failed to update room lastMessageAt:', err.message);
    });

    let messageObj;
    if (senderUsername) {
      messageObj = doc.toObject();
      messageObj.senderId = { _id: senderId, username: senderUsername };
    } else {
      const populated = await doc.populate('senderId', 'username');
      messageObj = populated.toObject();
    }
    return { message: messageObj, deduped: false };
  } catch (err) {
    // Idempotent retry: return existing message if clientMsgId already exists in this room
    if (err.code === 11000 && clientMsgId) {
      const existing = await Message.findOne({ roomId, clientMsgId })
        .populate('senderId', 'username')
        .lean();
      if (existing) {
        return { message: existing, deduped: true };
      }
    }
    throw err;
  }
};

const getMessages = async ({ userId, roomId, cursor, limit = 30 }) => {
  await roomService.assertMember(userId, roomId);

  const filter = { roomId };
  if (cursor) {
    filter._id = { $lt: cursor };
  }

  const docs = await Message.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate('senderId', 'username')
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor = hasMore ? page[page.length - 1]._id.toString() : null;

  return {
    messages: page.reverse(),
    nextCursor,
    hasMore,
  };
};

const markDelivered = async ({ userId, roomId, messageIds }) => {
  if (!Array.isArray(messageIds) || messageIds.length === 0) return [];
  await roomService.assertMember(userId, roomId);

  await Message.updateMany(
    { _id: { $in: messageIds }, roomId, deliveredTo: { $ne: userId } },
    { $addToSet: { deliveredTo: userId } }
  );
  return messageIds;
};

const markRead = async ({ userId, roomId, upToMessageId }) => {
  await roomService.assertMember(userId, roomId);

  const now = new Date();
  await Room.updateOne(
    { _id: roomId, 'members.userId': userId },
    { $set: { 'members.$.lastReadAt': now } }
  );

  const filter = {
    roomId,
    'readBy.userId': { $ne: userId },
  };
  if (upToMessageId) {
    filter._id = { $lte: upToMessageId };
  }

  const targetDocs = await Message.find(filter).select('_id').lean();
  const messageIds = targetDocs.map((d) => d._id.toString());

  if (messageIds.length > 0) {
    await Message.updateMany(
      { _id: { $in: messageIds }, 'readBy.userId': { $ne: userId } },
      {
        $addToSet: { deliveredTo: userId },
        $push: { readBy: { userId, readAt: now } },
      }
    );
  }

  return { messageIds, readAt: now };
};

const getUnreadCounts = async (userId) => {
  const rooms = await Room.find({ 'members.userId': userId }).select('_id members').lean();
  const userObjId = new mongoose.Types.ObjectId(userId);

  const counts = await Promise.all(
    rooms.map(async (room) => {
      const member = room.members.find((m) => m.userId.toString() === userId);
      const lastReadAt = member?.lastReadAt || new Date(0);
      const unreadCount = await Message.countDocuments({
        roomId: room._id,
        createdAt: { $gt: lastReadAt },
        senderId: { $ne: userObjId },
      });
      return [room._id.toString(), unreadCount];
    })
  );

  return Object.fromEntries(counts);
};

module.exports = { createMessage, getMessages, markDelivered, markRead, getUnreadCounts };
