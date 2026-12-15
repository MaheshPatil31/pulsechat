const { Router } = require('express');
const requireAuth = require('../middleware/auth.middleware');
const User = require('../models/User');

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const q = (req.query.q || '').trim();
    const filter = { _id: { $ne: req.user.id } };
    if (q) {
      filter.username = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }
    const users = await User.find(filter).select('username lastSeenAt').limit(20).lean();
    res.json({
      ok: true,
      data: {
        users: users.map((u) => ({
          id: u._id.toString(),
          username: u.username,
          lastSeenAt: u.lastSeenAt,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
