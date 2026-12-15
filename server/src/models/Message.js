const mongoose = require('mongoose');

const readReceiptSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    readAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    clientMsgId: {
      type: String,
      default: undefined,
    },
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    type: {
      type: String,
      enum: ['text', 'image'],
      default: 'text',
    },
    deliveredTo: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    readBy: {
      type: [readReceiptSchema],
      default: [],
    },
  },
  { timestamps: true }
);

// Powers cursor-based pagination (roomId equality + _id < cursor range scan, no in-memory sort)
messageSchema.index({ roomId: 1, _id: -1 });
// Enforces idempotent message sends (deduplication on client retries)
messageSchema.index(
  { roomId: 1, clientMsgId: 1 },
  { unique: true, partialFilterExpression: { clientMsgId: { $type: 'string' } } }
);

module.exports = mongoose.model('Message', messageSchema);
