const buckets = new Map();

const rateLimit = ({ windowMs = 60000, limit = 30, keyPrefix = "rate" } = {}) =>
  (req, res, next) => {
    const key = `${keyPrefix}:${req.auth?.userId || req.ip}`;
    const now = Date.now();
    const bucket = buckets.get(key);
    const active = bucket && now - bucket.startedAt < windowMs
      ? bucket
      : { startedAt: now, count: 0 };
    active.count += 1;
    buckets.set(key, active);
    if (active.count > limit) {
      res.set("Retry-After", String(Math.ceil((windowMs - (now - active.startedAt)) / 1000)));
      return res.status(429).json({ success: false, message: "Too many location requests. Please try again shortly." });
    }
    return next();
  };

module.exports = rateLimit;
