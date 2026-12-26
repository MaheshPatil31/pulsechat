const roomService = require('../services/room.service');
const messageService = require('../services/message.service');

const createRoom = async (req, res, next) => {
  try {
    const data = await roomService.createRoom(req.user.id, req.body);
    res.status(201).json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};

const listPublic = async (_req, res, next) => {
  try {
    const rooms = await roomService.listPublicRooms();
    res.json({ ok: true, data: { rooms } });
  } catch (err) {
    next(err);
  }
};

const listMine = async (req, res, next) => {
  try {
    const [rooms, unreads] = await Promise.all([
      roomService.listMyRooms(req.user.id),
      messageService.getUnreadCounts(req.user.id),
    ]);
    const enriched = rooms.map((r) => ({
      ...r,
      unreadCount: unreads[r._id.toString()] || 0,
    }));
    res.json({ ok: true, data: { rooms: enriched } });
  } catch (err) {
    next(err);
  }
};

const createOrGetDm = async (req, res, next) => {
  try {
    const room = await roomService.getOrCreateDm(req.user.id, req.body.targetUserId);
    res.status(200).json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const joinRoom = async (req, res, next) => {
  try {
    const room = await roomService.joinRoom(req.user.id, req.params.roomId);
    res.json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const joinPrivateRoom = async (req, res, next) => {
  try {
    const room = await roomService.joinPrivateRoom(req.user.id, req.body.code);
    res.json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const regenerateInviteCode = async (req, res, next) => {
  try {
    const data = await roomService.regenerateInviteCode(req.user.id, req.params.roomId);
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};

const leaveRoom = async (req, res, next) => {
  try {
    const room = await roomService.leaveRoom(req.user.id, req.params.roomId);
    res.json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const deleteRoom = async (req, res, next) => {
  try {
    const result = await roomService.deletePublicRoom(req.user.id, req.params.roomId);
    await messageService.invalidateMessageCache(result.roomId);

    const io = req.app.get('io');
    if (io) {
      io.emit('room:deleted', {
        roomId: result.roomId,
        roomName: result.roomName,
        deletedBy: req.user.id,
      });
      io.in(`room:${result.roomId}`).socketsLeave(`room:${result.roomId}`);
    }

    res.json({ ok: true, data: result });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  createRoom,
  listPublic,
  listMine,
  createOrGetDm,
  joinRoom,
  joinPrivateRoom,
  regenerateInviteCode,
  leaveRoom,
  deleteRoom,
};
