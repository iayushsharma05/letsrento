const { getRedis } = require("../config/redis");

const buckets = new Map();

const checkMemoryLimit = (key, windowMs, limit) => {
  const now = Date.now();
  const bucket = buckets.get(key);
  const active = bucket && now - bucket.startedAt < windowMs
    ? bucket
    : { startedAt: now, count: 0 };
  active.count += 1;
  buckets.set(key, active);
  return {
    allowed: active.count <= limit,
    retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - active.startedAt)) / 1000)),
  };
};

// Uses Upstash Redis fixed-window INCR+EXPIRE when configured, falling back to in-memory Map.
const rateLimit = ({ windowMs = 60000, limit = 30, keyPrefix = "rate" } = {}) =>
  async (req, res, next) => {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    const windowId = Math.floor(Date.now() / windowMs);
    const id = req.auth?.userId || req.ip || "anon";
    const memoryKey = `${keyPrefix}:${id}`;
    const redis = getRedis();

    let allowed = true;
    let retryAfterSec = windowSec;

    if (redis) {
      try {
        const redisKey = `lr:rl:${keyPrefix}:${id}:${windowId}`;
        const count = await redis.incr(redisKey);
        if (count === 1) {
          await redis.expire(redisKey, windowSec + 1);
        }
        allowed = count <= limit;
        retryAfterSec = Math.max(1, windowSec - (Math.floor(Date.now() / 1000) % windowSec));
      } catch {
        // Non-fatal: fall back to local memory limiter if Redis is temporarily unreachable.
        ({ allowed, retryAfterSec } = checkMemoryLimit(memoryKey, windowMs, limit));
      }
    } else {
      ({ allowed, retryAfterSec } = checkMemoryLimit(memoryKey, windowMs, limit));
    }

    if (!allowed) {
      res.set?.("Retry-After", String(retryAfterSec));
      return res.status(429).json({
        success: false,
        message: "Too many location requests. Please try again shortly.",
      });
    }
    return next();
  };

module.exports = rateLimit;
