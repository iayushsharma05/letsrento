const { getRedis, isRedisConfigured } = require("../config/redis");

const MAX_MEMORY_ENTRIES = 250;
const memoryCache = new Map();

const getFromMemory = (key) => {
  const entry = memoryCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return undefined;
  }
  return entry.value;
};

const setInMemory = (key, value, ttlSeconds) => {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey !== undefined) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + Math.max(1, Number(ttlSeconds) || 60) * 1000,
  });
};

const cacheGet = async (key) => {
  const localHit = getFromMemory(key);
  if (localHit !== undefined) return localHit;

  const redis = getRedis();
  if (!redis) return undefined;

  try {
    const remote = await redis.get(key);
    if (remote === null || remote === undefined) return undefined;
    // Warm short-lived local copy to reduce repeat Upstash REST commands on hot keys.
    setInMemory(key, remote, 60);
    return remote;
  } catch {
    return undefined;
  }
};

const cacheSet = async (key, value, ttlSeconds = 300) => {
  const ttl = Math.max(1, Math.round(Number(ttlSeconds) || 300));
  setInMemory(key, value, ttl);

  const redis = getRedis();
  if (!redis) return false;

  try {
    await redis.set(key, value, { ex: ttl });
    return true;
  } catch {
    return false;
  }
};

const cacheDel = async (...keys) => {
  const flat = keys.flat().filter(Boolean);
  if (!flat.length) return;
  for (const key of flat) memoryCache.delete(key);

  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.del(...flat);
  } catch {
    // Non-fatal: cache entries expire via TTL.
  }
};

// Lightweight namespace versioning (1 INCR instead of expensive SCAN on free tier).
const getCacheVersion = async (namespace) => {
  const key = `lr:ver:${namespace}`;
  const value = await cacheGet(key);
  return Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 1;
};

const bumpCacheVersion = async (namespace) => {
  const key = `lr:ver:${namespace}`;
  memoryCache.delete(key);
  const redis = getRedis();
  if (!redis) {
    const next = (getFromMemory(key) || 1) + 1;
    setInMemory(key, next, 3600);
    return next;
  }
  try {
    const next = await redis.incr(key);
    setInMemory(key, next, 60);
    return next;
  } catch {
    return 1;
  }
};

module.exports = {
  isRedisConfigured,
  cacheGet,
  cacheSet,
  cacheDel,
  getCacheVersion,
  bumpCacheVersion,
};
