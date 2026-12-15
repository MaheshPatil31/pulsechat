const bcrypt = require('bcryptjs');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
} = require('../utils/jwt');

const SALT_ROUNDS = 10;
const MAX_REFRESH_TOKENS = 5;

const issueTokens = async (user) => {
  const payload = { sub: user._id.toString(), username: user.username };
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  const hash = hashToken(refreshToken);
  user.refreshTokenHashes = [...(user.refreshTokenHashes || []), hash].slice(-MAX_REFRESH_TOKENS);
  await user.save();

  return { accessToken, refreshToken };
};

const register = async ({ username, email, password }) => {
  const existing = await User.findOne({ $or: [{ email }, { username }] });
  if (existing) {
    const field = existing.email === email ? 'Email' : 'Username';
    throw new AppError(`${field} already in use`, 409, 'DUPLICATE_USER');
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const user = await User.create({ username, email, passwordHash });
  const tokens = await issueTokens(user);

  return { user: user.toPublicJSON(), ...tokens };
};

const login = async ({ email, password }) => {
  const user = await User.findOne({ email }).select('+passwordHash +refreshTokenHashes');
  if (!user) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const tokens = await issueTokens(user);
  return { user: user.toPublicJSON(), ...tokens };
};

const refresh = async (refreshToken) => {
  if (!refreshToken) {
    throw new AppError('Refresh token required', 401, 'MISSING_REFRESH_TOKEN');
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokenHashes');
  if (!user) {
    throw new AppError('User not found', 401, 'INVALID_REFRESH_TOKEN');
  }

  const incomingHash = hashToken(refreshToken);
  const idx = user.refreshTokenHashes.indexOf(incomingHash);

  if (idx === -1) {
    // Token reuse detected: revoke all sessions for safety
    user.refreshTokenHashes = [];
    await user.save();
    throw new AppError('Refresh token reuse detected', 401, 'TOKEN_REUSE_DETECTED');
  }

  // Rotate: remove used token hash before issuing a new pair
  user.refreshTokenHashes.splice(idx, 1);
  const tokens = await issueTokens(user);
  return { user: user.toPublicJSON(), ...tokens };
};

const logout = async (userId, refreshToken) => {
  if (!refreshToken) return;
  const hash = hashToken(refreshToken);
  await User.updateOne({ _id: userId }, { $pull: { refreshTokenHashes: hash } });
};

const getMe = async (userId) => {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }
  return user.toPublicJSON();
};

module.exports = { register, login, refresh, logout, getMe };
