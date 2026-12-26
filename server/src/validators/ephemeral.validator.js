const { z } = require('zod');

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const createEphemeralRoomSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Room name must be at least 2 characters').max(60),
    ttlMinutes: z.union([z.literal(3), z.literal(5), z.literal(10)]),
    memberIds: z.array(z.string().regex(objectIdRegex, 'Invalid user ID')).max(20).optional(),
  }),
});

const inviteEphemeralSchema = z.object({
  params: z.object({
    roomId: z.string().min(6),
  }),
  body: z.object({
    targetUserId: z.string().regex(objectIdRegex, 'Invalid targetUserId'),
  }),
});

const joinEphemeralByCodeSchema = z.object({
  body: z.object({
    code: z.string().trim().min(4, 'Invite code is required').max(16),
  }),
});

const ephemeralRoomIdParamSchema = z.object({
  params: z.object({
    roomId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid roomId'),
  }),
});

const ephemeralSendPayloadSchema = z.object({
  roomId: z.string().min(6),
  content: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  clientMsgId: z.string().min(1).max(100).optional(),
});

module.exports = {
  createEphemeralRoomSchema,
  inviteEphemeralSchema,
  joinEphemeralByCodeSchema,
  ephemeralRoomIdParamSchema,
  ephemeralSendPayloadSchema,
};
