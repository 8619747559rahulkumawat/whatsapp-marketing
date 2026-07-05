const sendSuccess = (res, data = {}, statusCode = 200) => {
  return res.status(statusCode).json({ success: true, ...data });
};

const sendError = (res, message, statusCode = 500, details = null) => {
  const body = { success: false, message };
  if (details && process.env.NODE_ENV !== 'production') body.details = details;
  return res.status(statusCode).json(body);
};

const sendPaginated = (res, items, total, page, limit) => {
  return res.json({
    success: true,
    items,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    },
  });
};

const pick = (obj, fields) => {
  const result = {};
  for (const key of fields) {
    if (obj && obj[key] !== undefined) result[key] = obj[key];
  }
  return result;
};

module.exports = { sendSuccess, sendError, sendPaginated, pick };