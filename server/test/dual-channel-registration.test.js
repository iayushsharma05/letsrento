const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const EmailOtpRateLimit = require("../models/EmailOtpRateLimit");
const emailOtpService = require("../services/emailOtp.service");
const { verifyEmailOtp } = require("../controllers/emailAuth.controller");

const challengeToken = "email-registration-token-with-sufficient-length";
const otp = "482915";
const email = "aarav@example.com";

const response = () => ({
  statusCode: 200,
  cookies: {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  cookie(name, value, options) { this.cookies[name] = { value, options }; },
});

const prepareRegistration = (t, phoneVerified) => {
  const previous = {
    otpSecret: process.env.OTP_HMAC_SECRET,
    jwtSecret: process.env.JWT_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
  };
  process.env.OTP_HMAC_SECRET = "r".repeat(32);
  process.env.JWT_SECRET = "test-jwt-secret-that-is-long-enough";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough";
  t.after(() => {
    if (previous.otpSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = previous.otpSecret;
    if (previous.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous.jwtSecret;
    if (previous.refreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previous.refreshSecret;
  });

  const now = new Date();
  const pending = {
    _id: new mongoose.Types.ObjectId(),
    challengeTokenHash: emailOtpService.hashToken(challengeToken),
    firstName: "Aarav",
    lastName: "Sharma",
    username: "aarav",
    email,
    phone: "+919876543210",
    passwordHash: "already-hashed-password",
    otpDigest: emailOtpService.createOtpDigest({
      purpose: "registration",
      email,
      challengeToken,
      otp,
    }),
    otpExpiresAt: new Date(now.getTime() + 5 * 60 * 1000),
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    attempts: 0,
  };
  let updates = 0;
  t.mock.method(EmailOtpRateLimit, "findOneAndUpdate", async () => ({ count: 1 }));
  t.mock.method(PendingRegistration, "findOne", async () => pending);
  t.mock.method(PendingRegistration, "findOneAndUpdate", async () => {
    updates += 1;
    return {
      ...pending,
      emailVerifiedAt: now,
      phoneVerifiedAt: phoneVerified ? now : undefined,
      consumedAt: updates > 1 ? now : undefined,
    };
  });
  t.mock.method(PendingRegistration, "deleteOne", async () => ({ deletedCount: 1 }));
  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));
  const saveUser = t.mock.method(User.prototype, "save", async function save() { return this; });
  const createSession = t.mock.method(RefreshSession, "create", async (session) => session);
  return { saveUser, createSession };
};

test("email OTP verification alone leaves registration pending without a login session", async (t) => {
  const { saveUser, createSession } = prepareRegistration(t, false);
  const res = response();

  await verifyEmailOtp({ body: { challengeToken, otp }, ip: "192.0.2.1" }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.emailVerified, true);
  assert.equal(res.body.requiresPhoneVerification, true);
  assert.equal(res.body.token, undefined);
  assert.equal(saveUser.mock.callCount(), 0);
  assert.equal(createSession.mock.callCount(), 0);
});

test("a registration session is issued only after email and phone are verified", async (t) => {
  const { saveUser, createSession } = prepareRegistration(t, true);
  const res = response();

  await verifyEmailOtp({ body: { challengeToken, otp, role: "admin" }, ip: "192.0.2.1" }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(res.body.token);
  assert.equal(res.body.user.isPhoneVerified, true);
  assert.notEqual(res.body.user.role, "admin");
  assert.equal(saveUser.mock.callCount(), 1);
  assert.equal(createSession.mock.callCount(), 1);
});
