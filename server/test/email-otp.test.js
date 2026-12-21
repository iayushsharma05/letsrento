const { test } = require("node:test");
const assert = require("node:assert/strict");
const EmailOtpRateLimit = require("../models/EmailOtpRateLimit");
const { enforceSendLimits, enforceVerifyIpLimit } = require("../services/emailOtp.service");

function mockRateLimits(t) {
  const previousSecret = process.env.OTP_HMAC_SECRET;
  process.env.OTP_HMAC_SECRET = "x".repeat(32);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = previousSecret;
  });

  // Keep Mongoose's query validation in the test, including its pipeline opt-in.
  const counts = new Map();
  t.mock.method(EmailOtpRateLimit.collection, "findOneAndUpdate", async ({ _id }, pipeline, options) => {
    assert.ok(Array.isArray(pipeline));
    assert.equal(options.upsert, true);
    assert.equal(options.returnDocument, "after");
    const count = (counts.get(_id) || 0) + 1;
    counts.set(_id, count);
    return { _id, count };
  });
}

test("OTP requests enforce both email and IP limits through Mongoose", async (t) => {
  mockRateLimits(t);
  const ip = "192.0.2.1";
  const email = "signup@example.com";
  for (let i = 0; i < 5; i++) {
    assert.equal(await enforceSendLimits({ email, ip }), true);
  }
  assert.equal(await enforceSendLimits({ email, ip }), false);
  for (let i = 0; i < 15; i++) {
    assert.equal(await enforceSendLimits({ email: `signup${i}@example.com`, ip }), true);
  }
  assert.equal(await enforceSendLimits({ email: "next@example.com", ip }), false);
  assert.equal(await enforceVerifyIpLimit(ip), true);
});

test("OTP verification uses a separate counter for each IP", async (t) => {
  mockRateLimits(t);
  for (let i = 0; i < 30; i++) {
    assert.equal(await enforceVerifyIpLimit("192.0.2.1"), true);
  }
  assert.equal(await enforceVerifyIpLimit("192.0.2.1"), false);
  assert.equal(await enforceVerifyIpLimit("192.0.2.2"), true);
});
