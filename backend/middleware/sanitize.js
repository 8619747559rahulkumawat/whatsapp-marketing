/**
 * NoSQL-injection guard.
 *
 * Rejects any request where a body/query/params key starts with `$`
 * or contains `.` (e.g. `{"$gt": ""}`, `{"a.b": 1}`), which are the
 * classic MongoDB operator-injection vectors. Legitimate app payloads
 * never use such keys.
 */
function hasBadKey(value, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => hasBadKey(v, depth + 1));
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) return true;
    if (hasBadKey(value[key], depth + 1)) return true;
  }
  return false;
}

const sanitize = (req, res, next) => {
  try {
    if (hasBadKey(req.body) || hasBadKey(req.query) || hasBadKey(req.params)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid input: keys starting with "$" or containing "." are not allowed'
      });
    }
    next();
  } catch (err) {
    return res.status(400).json({ success: false, message: 'Invalid input' });
  }
};

module.exports = { sanitize, hasBadKey };
