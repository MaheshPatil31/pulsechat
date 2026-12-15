const messageService = require('../services/message.service');

const getMessages = async (req, res, next) => {
  try {
    const { roomId } = req.params;
    const { cursor, limit } = req.query;
    const data = await messageService.getMessages({
      userId: req.user.id,
      roomId,
      cursor,
      limit,
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};

const sendMessage = async (req, res, next) => {
  try {
    const { roomId } = req.params;
    const { content, clientMsgId, type } = req.body;
    const result = await messageService.createMessage({
      roomId,
      senderId: req.user.id,
      senderUsername: req.user.username,
      content,
      clientMsgId,
      type,
    });
    res.status(result.deduped ? 200 : 201).json({ ok: true, data: result });
  } catch (err) {
    next(err);
  }
};

module.exports = { getMessages, sendMessage };
