const ephemeralService = require('../services/ephemeral.service');

const createRoom = async (req, res, next) => {
  try {
    const room = await ephemeralService.createRoom(req.user.id, req.body);
    res.status(201).json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const listMine = async (req, res, next) => {
  try {
    const rooms = await ephemeralService.listMyRooms(req.user.id);
    res.json({ ok: true, data: { rooms } });
  } catch (err) {
    next(err);
  }
};

const invite = async (req, res, next) => {
  try {
    const room = await ephemeralService.inviteMember(
      req.user.id,
      req.params.roomId,
      req.body.targetUserId
    );
    const io = req.app.get('io');
    if (io) {
      io.to(`user:${req.body.targetUserId}`).emit('ephemeral:invited', { room });
    }
    res.json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const joinByCode = async (req, res, next) => {
  try {
    const room = await ephemeralService.joinByCode(req.user.id, req.body.code);
    res.json({ ok: true, data: { room } });
  } catch (err) {
    next(err);
  }
};

const getMessages = async (req, res, next) => {
  try {
    const data = await ephemeralService.getMessages(req.user.id, req.params.roomId);
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};

const deleteRoom = async (req, res, next) => {
  try {
    const result = await ephemeralService.deleteRoom(req.user.id, req.params.roomId);
    const io = req.app.get('io');
    if (io) {
      io.in(`ephemeral:${result.roomId}`).socketsLeave(`ephemeral:${result.roomId}`);
    }
    res.json({ ok: true, data: result });
  } catch (err) {
    next(err);
  }
};

module.exports = { createRoom, listMine, invite, joinByCode, getMessages, deleteRoom };
