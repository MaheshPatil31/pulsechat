const { Router } = require('express');
const messageController = require('../controllers/message.controller');
const requireAuth = require('../middleware/auth.middleware');
const validate = require('../middleware/validate');
const { getMessagesSchema, sendMessageHttpSchema } = require('../validators/message.validator');

const router = Router({ mergeParams: true });

router.use(requireAuth);

router.get('/', validate(getMessagesSchema), messageController.getMessages);
router.post('/', validate(sendMessageHttpSchema), messageController.sendMessage);

module.exports = router;
