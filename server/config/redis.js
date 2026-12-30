const { Redis } = require("@upstash/redis");

let client = null;
let initializedForUrl = "";

const getUpstashEnv = () => ({
  url: String(process.env.UPSTASH_REDIS_REST_URL || "").trim(),
  token: String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim(),
});

const isRedisConfigured = () => {
  const { url, token } = getUpstashEnv();
  return Boolean(url && token);
};

// Lazy singleton so tests/dev work safely even when Upstash env vars are absent.
const getRedis = () => {
  const { url, token } = getUpstashEnv();
  if (!url || !token) return null;
  if (!client || initializedForUrl !== url) {
    client = new Redis({ url, token });
    initializedForUrl = url;
  }
  return client;
};

module.exports = {
  getRedis,
  isRedisConfigured,
};
