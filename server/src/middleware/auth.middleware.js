const AppError = require('../utils/AppError');
const { verifyAccessToken } = require('../utils/jwt');

const requireAuth = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  const token = header.slice(7);
  try {
    const decoded = verifyAccessToken(token);
    req.user = { id: decoded.sub, username: decoded.username };
    return next();
  } catch {
    return next(new AppError('Invalid or expired token', 401, 'INVALID_TOKEN'));
  }
};

module.exports = requireAuth;
