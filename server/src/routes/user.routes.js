const { Router } = require('express');
const env = require('../config/env');
const requireAuth = require('../middleware/auth.middleware');
const userService = require('../services/user.service');

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const users = await userService.listUsers(req.user.id, req.query.q || '');
    res.json({ ok: true, data: { users } });
  } catch (err) {
    next(err);
  }
});

router.delete('/me', async (req, res, next) => {
  try {
    const result = await userService.deleteMyAccount(req.user.id);
    res.clearCookie('refreshToken', {
      path: '/api/auth',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: env.NODE_ENV === 'production',
    });
    res.json({ ok: true, data: result });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
