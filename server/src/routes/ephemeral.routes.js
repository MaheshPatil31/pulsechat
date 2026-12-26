const { Router } = require('express');
const ephemeralController = require('../controllers/ephemeral.controller');
const requireAuth = require('../middleware/auth.middleware');
const validate = require('../middleware/validate');
const {
  createEphemeralRoomSchema,
  inviteEphemeralSchema,
  joinEphemeralByCodeSchema,
  ephemeralRoomIdParamSchema,
} = require('../validators/ephemeral.validator');

const router = Router();
router.use(requireAuth);

router.post('/', validate(createEphemeralRoomSchema), ephemeralController.createRoom);
router.get('/', ephemeralController.listMine);
router.post('/join', validate(joinEphemeralByCodeSchema), ephemeralController.joinByCode);
router.post('/:roomId/invite', validate(inviteEphemeralSchema), ephemeralController.invite);
router.get('/:roomId/messages', ephemeralController.getMessages);
router.delete('/:roomId', validate(ephemeralRoomIdParamSchema), ephemeralController.deleteRoom);

module.exports = router;
