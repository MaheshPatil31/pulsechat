const AppError = require('../utils/AppError');

const validate = (schema) => (req, _res, next) => {
  const result = schema.safeParse({
    body: req.body,
    query: req.query,
    params: req.params,
  });

  if (!result.success) {
    const message = result.error.issues.map((i) => i.message).join(', ');
    return next(new AppError(message, 400, 'VALIDATION_ERROR'));
  }

  if (result.data.body) req.body = result.data.body;
  if (result.data.query) req.query = result.data.query;
  if (result.data.params) req.params = result.data.params;
  return next();
};

module.exports = validate;
