const { z } = require('zod');

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const createRoomSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Room name must be at least 2 characters').max(60),
  }),
});

const createDmSchema = z.object({
  body: z.object({
    targetUserId: z.string().regex(objectIdRegex, 'Invalid targetUserId'),
  }),
});

const roomIdParamSchema = z.object({
  params: z.object({
    roomId: z.string().regex(objectIdRegex, 'Invalid roomId'),
  }),
});

module.exports = { createRoomSchema, createDmSchema, roomIdParamSchema };
