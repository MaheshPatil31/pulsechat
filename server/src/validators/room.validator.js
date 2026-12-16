const { z } = require('zod');

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const createRoomSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Room name must be at least 2 characters').max(60),
    type: z.enum(['public', 'private']).default('public'),
  }),
});

const joinPrivateRoomSchema = z.object({
  body: z.object({
    code: z.string().trim().min(6).max(32),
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

module.exports = { createRoomSchema, joinPrivateRoomSchema, createDmSchema, roomIdParamSchema };
