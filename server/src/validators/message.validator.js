const { z } = require('zod');

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const getMessagesSchema = z.object({
  params: z.object({
    roomId: z.string().regex(objectIdRegex, 'Invalid roomId'),
  }),
  query: z.object({
    cursor: z.string().regex(objectIdRegex, 'Invalid cursor').optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
  }),
});

const sendMessagePayloadSchema = z.object({
  roomId: z.string().regex(objectIdRegex, 'Invalid roomId'),
  content: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  clientMsgId: z.string().min(1).max(100).optional(),
  type: z.enum(['text', 'image']).default('text'),
});

const sendMessageHttpSchema = z.object({
  params: z.object({
    roomId: z.string().regex(objectIdRegex, 'Invalid roomId'),
  }),
  body: z.object({
    content: z.string().trim().min(1, 'Message cannot be empty').max(2000),
    clientMsgId: z.string().min(1).max(100).optional(),
    type: z.enum(['text', 'image']).default('text'),
  }),
});

module.exports = { getMessagesSchema, sendMessagePayloadSchema, sendMessageHttpSchema };
