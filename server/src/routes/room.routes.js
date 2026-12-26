const { Router } = require('express');
const roomController = require('../controllers/room.controller');
const requireAuth = require('../middleware/auth.middleware');
const validate = require('../middleware/validate');
const {
  createRoomSchema,
  joinPrivateRoomSchema,
  createDmSchema,
  roomIdParamSchema,
} = require('../validators/room.validator');
const messageRoutes = require('./message.routes');

const router = Router();

router.use(requireAuth);

router.post('/', validate(createRoomSchema), roomController.createRoom);
router.get('/', roomController.listMine);
router.get('/public', roomController.listPublic);
router.post('/dm', validate(createDmSchema), roomController.createOrGetDm);
router.post('/join-private', validate(joinPrivateRoomSchema), roomController.joinPrivateRoom);
router.post('/:roomId/invite-code', validate(roomIdParamSchema), roomController.regenerateInviteCode);
router.post('/:roomId/join', validate(roomIdParamSchema), roomController.joinRoom);
router.post('/:roomId/leave', validate(roomIdParamSchema), roomController.leaveRoom);
router.delete('/:roomId', validate(roomIdParamSchema), roomController.deleteRoom);
router.use('/:roomId/messages', messageRoutes);

module.exports = router;
