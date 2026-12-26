const { Server } = require('socket.io');
const env = require('../config/env');
const { verifyAccessToken } = require('../utils/jwt');
const roomService = require('../services/room.service');
const messageService = require('../services/message.service');
const ephemeralService = require('../services/ephemeral.service');
const userService = require('../services/user.service');
const PresenceService = require('../services/presence.service');
const createRateLimiter = require('../middleware/rateLimiter');
const { createRedisClient } = require('../config/redis');
const { sendMessagePayloadSchema } = require('../validators/message.validator');
const { ephemeralSendPayloadSchema } = require('../validators/ephemeral.validator');

const initSocket = (httpServer, { adapter, redisClient } = {}) => {
  const io = new Server(httpServer, {
    cors: {
      origin: env.CLIENT_URL,
      credentials: true,
    },
  });

  if (adapter) {
    io.adapter(adapter);
  }

  const redis = redisClient || createRedisClient();
  roomService.setCacheRedis(redis);
  ephemeralService.setRedis(redis);
  userService.setRedis(redis);
  const presence = new PresenceService(redis);
  const msgLimiter = createRateLimiter(redis, {
    windowMs: env.MSG_RATE_LIMIT_WINDOW_MS,
    max: env.MSG_RATE_LIMIT_MAX,
  });

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

    if (!token) {
      return next(new Error('UNAUTHORIZED: Missing token'));
    }

    try {
      const decoded = verifyAccessToken(token);
      socket.data.user = { id: decoded.sub, username: decoded.username };
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED: Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    const { id: userId, username } = socket.data.user;
    socket.join(`user:${userId}`);

    socket.on('room:join', async ({ roomId } = {}, ack) => {
      try {
        await roomService.assertMember(userId, roomId);
        await socket.join(`room:${roomId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: err.code || 'FORBIDDEN', message: err.message } });
        }
      }
    });

    socket.on('room:leave', async ({ roomId } = {}, ack) => {
      await socket.leave(`room:${roomId}`);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('ephemeral:join', async ({ roomId } = {}, ack) => {
      try {
        await ephemeralService.assertMember(userId, roomId);
        await socket.join(`ephemeral:${roomId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: err.code || 'FORBIDDEN', message: err.message } });
        }
      }
    });

    socket.on('ephemeral:send', async (rawPayload, ack) => {
      const parsed = ephemeralSendPayloadSchema.safeParse(rawPayload);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join(', ');
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: msg } });
        }
        return;
      }

      try {
        const allowed = await msgLimiter.check(`msg:${userId}`);
        if (!allowed) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              error: { code: 'RATE_LIMITED', message: 'Too many messages, slow down' },
            });
          }
          return;
        }

        const { message, deduped } = await ephemeralService.createMessage({
          ...parsed.data,
          senderId: userId,
          senderUsername: username,
        });

        if (!deduped) {
          io.to(`ephemeral:${parsed.data.roomId}`).emit('ephemeral:new', { message });
        }
        if (typeof ack === 'function') {
          ack({ ok: true, message, deduped });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: err.code || 'INTERNAL_ERROR', message: err.message } });
        }
      }
    });

    socket.on('message:send', async (rawPayload, ack) => {
      const parsed = sendMessagePayloadSchema.safeParse(rawPayload);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join(', ');
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: 'VALIDATION_ERROR', message: msg } });
        }
        return;
      }

      try {
        const allowed = await msgLimiter.check(`msg:${userId}`);
        if (!allowed) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              error: { code: 'RATE_LIMITED', message: 'Too many messages, slow down' },
            });
          }
          return;
        }

        const { message, deduped } = await messageService.createMessage({
          ...parsed.data,
          senderId: userId,
          senderUsername: username,
        });

        if (!deduped) {
          io.to(`room:${parsed.data.roomId}`).emit('message:new', { message });
        }
        if (typeof ack === 'function') {
          ack({ ok: true, message, deduped });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { code: err.code || 'INTERNAL_ERROR', message: err.message } });
        }
      }
    });

    socket.on('typing:start', ({ roomId } = {}) => {
      if (!roomId) return;
      socket.to(`room:${roomId}`).emit('typing:update', {
        roomId,
        userId,
        username,
        isTyping: true,
      });
    });

    socket.on('typing:stop', ({ roomId } = {}) => {
      if (!roomId) return;
      socket.to(`room:${roomId}`).emit('typing:update', {
        roomId,
        userId,
        username,
        isTyping: false,
      });
    });

    socket.on('message:delivered', async ({ roomId, messageIds } = {}) => {
      try {
        const updatedIds = await messageService.markDelivered({ userId, roomId, messageIds });
        if (updatedIds.length > 0) {
          io.to(`room:${roomId}`).emit('message:status', {
            roomId,
            messageIds: updatedIds,
            status: 'delivered',
            userId,
            at: new Date().toISOString(),
          });
        }
      } catch {
        // Ignore invalid/non-member delivery acks
      }
    });

    socket.on('message:read', async ({ roomId, upToMessageId } = {}) => {
      try {
        const { messageIds, readAt } = await messageService.markRead({
          userId,
          roomId,
          upToMessageId,
        });
        if (messageIds.length > 0) {
          io.to(`room:${roomId}`).emit('message:status', {
            roomId,
            messageIds,
            status: 'read',
            userId,
            at: readAt.toISOString(),
          });
        }
      } catch {
        // Ignore invalid/non-member read acks
      }
    });

    socket.on('disconnect', async () => {
      try {
        const { becameOffline, lastSeenAt } = await presence.userDisconnected(userId, socket.id);
        if (becameOffline) {
          const rooms = await roomService.listMyRooms(userId);
          rooms.forEach((r) => {
            socket.to(`room:${r._id.toString()}`).emit('presence:update', {
              userId,
              status: 'offline',
              lastSeenAt,
            });
          });
        }
      } catch {
        // Non-fatal
      }
    });

    // Run async room auto-join and presence broadcast after listeners are attached
    (async () => {
      try {
        const [myRooms, myEphemeral] = await Promise.all([
          roomService.listMyRooms(userId),
          ephemeralService.listMyRooms(userId),
        ]);
        myRooms.forEach((r) => socket.join(`room:${r._id.toString()}`));
        myEphemeral.forEach((r) => socket.join(`ephemeral:${r._id}`));
        const becameOnline = await presence.userConnected(userId, socket.id);
        if (becameOnline) {
          myRooms.forEach((r) => {
            socket.to(`room:${r._id.toString()}`).emit('presence:update', {
              userId,
              status: 'online',
            });
          });
        }
      } catch {
        // Non-fatal
      }
    })();
  });

  return io;
};

module.exports = initSocket;
