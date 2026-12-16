const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['admin', 'member'], default: 'member' },
    joinedAt: { type: Date, default: Date.now },
    lastReadAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const roomSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      maxlength: 60,
      default: null,
    },
    type: {
      type: String,
      enum: ['public', 'private', 'dm'],
      required: true,
    },
    inviteCodeHash: {
      type: String,
      select: false,
      unique: true,
      sparse: true,
    },
    dmKey: {
      type: String,
      default: undefined,
    },
    members: {
      type: [memberSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

roomSchema.index({ dmKey: 1 }, { unique: true, sparse: true });
roomSchema.index({ 'members.userId': 1, lastMessageAt: -1 });

module.exports = mongoose.model('Room', roomSchema);
