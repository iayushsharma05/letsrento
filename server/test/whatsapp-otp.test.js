const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const WhatsAppOtpChallenge = require("../models/WhatsAppOtpChallenge");
const authController = require("../controllers/auth.controller");
const whatsappAuthService = require("../services/whatsappAuth.service");
const whatsappOtpService = require("../services/whatsappOtp.service");
const controller = require("../controllers/whatsappAuth.controller");
const { verifiedPhoneFilters } = require("../validations/profile");

const testPhone = "+919876543210";
const challengeToken = "a".repeat(43);

const makeResponse = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

const allowRateLimits = (t) => {
  t.mock.method(whatsappAuthService, "enforceWhatsAppSendLimits", async () => true);
  t.mock.method(whatsappAuthService, "enforceWhatsAppVerifyLimits", async () => true);
};

const makeChallenge = (overrides = {}) => ({
  _id: "64b000000000000000000002",
  phone: testPhone,
  purpose: "mobile_login",
  challengeTokenHash: whatsappAuthService.hashToken(challengeToken),
  attempts: 0,
  resendAfter: new Date(Date.now() + 60_000),
  expiresAt: new Date(Date.now() + 5 * 60_000),
  ...overrides,
});

const makeVerifiedUser = () => new User({
  _id: "64b000000000000000000001",
  firstName: "Aarav",
  lastName: "Sharma",
  username: "aarav",
  email: "aarav@example.com",
  phone: testPhone,
  mobile: testPhone,
  isPhoneVerified: true,
  phoneVerifiedAt: new Date(),
  password: "existing-password-hash",
  authenticationProviders: ["password", "whatsapp"],
  isVerified: true,
  role: "tenant",
  activeRole: "tenant",
  city: "Pune",
});

test("correct OTP signs in a verified account and a consumed challenge cannot be reused", async (t) => {
  allowRateLimits(t);
  const user = makeVerifiedUser();
  const challenge = makeChallenge({ userId: user._id });
  let consumed = false;
  const gateway = t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => consumed ? null : challenge);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => {
    if (consumed) return null;
    consumed = true;
    return challenge;
  });
  t.mock.method(User, "findOne", async (query) => {
    assert.equal(query._id, user._id);
    assert.equal(query.isPhoneVerified, true);
    assert.deepEqual(query.$or, verifiedPhoneFilters(testPhone));
    return user;
  });
  const issueSession = t.mock.method(authController, "issueSession", async () => ({ accessToken: "access-token" }));

  const first = makeResponse();
  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "mobile_login" },
    ip: "192.0.2.1",
  }, first);
  assert.equal(first.body.token, "access-token");
  assert.equal(first.body.user.isPhoneVerified, true);
  assert.equal(first.body.user.hasPassword, true);

  const replay = makeResponse();
  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "mobile_login" },
    ip: "192.0.2.1",
  }, replay);
  assert.equal(replay.statusCode, 400);
  assert.equal(gateway.mock.callCount(), 1);
  assert.equal(issueSession.mock.callCount(), 1);
});

test("Google-created users can sign in with a mobile code without a password", async (t) => {
  allowRateLimits(t);
  const user = new User({
    _id: "64b000000000000000000005",
    firstName: "Aarav",
    lastName: "Sharma",
    username: "aarav",
    email: "aarav@example.com",
    googleId: "google-subject",
    phone: testPhone,
    mobile: testPhone,
    whatsappPhone: testPhone,
    isPhoneVerified: true,
    authenticationProviders: ["google", "whatsapp"],
    role: "tenant",
    activeRole: "tenant",
    city: "Pune",
    profileComplete: true,
  });
  const challenge = makeChallenge({ userId: user._id });
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => challenge);
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(User, "findOne", async () => user);
  t.mock.method(authController, "issueSession", async () => ({ accessToken: "google-mobile-session" }));
  const response = makeResponse();

  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "mobile_login" },
    ip: "192.0.2.5",
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.token, "google-mobile-session");
  assert.equal(response.body.user.hasPassword, false);
  assert.equal(response.body.redirectTo, "/buyer");
});

test("incorrect codes stop at five attempts and expired challenges are rejected", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge();
  let attempts = 0;
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => ({ ...challenge, attempts }));
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.deepEqual(update, { $inc: { attempts: 1 } });
    attempts += 1;
    return { attempts };
  });
  const gateway = t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => false);

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = makeResponse();
    await controller.verifyWhatsAppOtp({ body: { challengeToken, otp: "111111" }, ip: "192.0.2.1" }, response);
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.attemptsRemaining, 5 - attempt);
  }
  const locked = makeResponse();
  await controller.verifyWhatsAppOtp({ body: { challengeToken, otp: "111111" }, ip: "192.0.2.1" }, locked);
  assert.equal(locked.statusCode, 400);
  assert.equal(gateway.mock.callCount(), 5);

  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => null);
  const expired = makeResponse();
  await controller.verifyWhatsAppOtp({ body: { challengeToken, otp: "482915" }, ip: "192.0.2.1" }, expired);
  assert.equal(expired.statusCode, 400);
  assert.match(expired.body.message, /expired|used/i);
});

test("resend cooldown is enforced without contacting OpenWA", async (t) => {
  allowRateLimits(t);
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => makeChallenge());
  const update = t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => null);
  const gateway = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const response = makeResponse();
  await controller.resendWhatsAppOtp({ body: { challengeToken, purpose: "mobile_login" }, ip: "192.0.2.1" }, response);
  assert.equal(response.statusCode, 429);
  assert.equal(update.mock.callCount(), 0);
  assert.equal(gateway.mock.callCount(), 0);
});

test("mobile-login resend preserves the challenge and sends a replacement code", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge({ userId: "64b000000000000000000006", resendAfter: new Date(Date.now() - 1000) });
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  const update = t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (query, changes) => {
    assert.equal(query.challengeTokenHash, whatsappAuthService.hashToken(challengeToken));
    assert.equal(query.resendAfter.$lte instanceof Date, true);
    assert.equal(changes.$set.attempts, 0);
    assert.equal(changes.$set.resendAfter instanceof Date, true);
    return challenge;
  });
  const send = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async (phone) => {
    assert.equal(phone, testPhone);
  });
  const response = makeResponse();

  await controller.resendWhatsAppOtp({
    body: { challengeToken, purpose: "mobile_login" },
    ip: "192.0.2.6",
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(update.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 1);
});

test("mobile OTP requests do not reveal account existence or expose gateway secrets", async (t) => {
  allowRateLimits(t);
  const user = makeVerifiedUser();
  const challenge = makeChallenge({ userId: user._id });
  t.mock.method(User, "findOne", async () => user);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.purpose, "mobile_login");
    assert.equal("otp" in update.$set, false);
    return challenge;
  });
  t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const response = makeResponse();
  await controller.sendWhatsAppOtp({
    body: { phone: "9876543210", purpose: "mobile_login" },
    ip: "192.0.2.2",
  }, response);
  assert.equal(response.statusCode, 202);
  assert.equal(response.body.challengeToken.length, 43);
  assert.match(response.body.message, /if this number can be used/i);
  assert.doesNotMatch(JSON.stringify(response.body), /OPENWA_API_KEY|wa_live_|otp/i);
});

test("unknown phone login receives the same generic response without sending an OTP", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge({ userId: null });
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => challenge);
  const send = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const response = makeResponse();

  await controller.sendWhatsAppOtp({
    body: { phone: "9876543210", purpose: "mobile_login" },
    ip: "192.0.2.3",
  }, response);

  assert.equal(response.statusCode, 202);
  assert.match(response.body.message, /if this number can be used/i);
  assert.equal(send.mock.callCount(), 0);
});

test("Google accounts with a verified WhatsApp phone receive mobile-login codes", async (t) => {
  allowRateLimits(t);
  const user = new User({
    _id: "64b000000000000000000004",
    googleId: "google-subject",
    authenticationProviders: ["google", "whatsapp"],
    whatsappPhone: "+91 98765 43210",
    isPhoneVerified: true,
    role: "tenant",
  });
  const challenge = makeChallenge({ userId: user._id });
  t.mock.method(User, "findOne", async (query) => {
    assert.equal(query.isPhoneVerified, true);
    assert.deepEqual(query.$or, verifiedPhoneFilters(testPhone));
    return user;
  });
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.purpose, "mobile_login");
    assert.equal(String(update.$set.userId), String(user._id));
    return challenge;
  });
  const send = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const response = makeResponse();

  await controller.sendWhatsAppOtp({
    body: { phone: "9876543210", purpose: "mobile_login" },
    ip: "192.0.2.4",
  }, response);

  assert.equal(response.statusCode, 202);
  assert.ok(response.body.challengeToken);
  assert.equal(send.mock.callCount(), 1);
});

test("OpenWA downtime is reported as a failure and challenge data is removed", async (t) => {
  allowRateLimits(t);
  t.mock.method(User, "findOne", async () => makeVerifiedUser());
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => ({ _id: "challenge-id" }));
  const cleanup = t.mock.method(WhatsAppOtpChallenge, "deleteOne", async () => ({ deletedCount: 1 }));
  t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => { throw new TypeError("fetch failed"); });
  const response = makeResponse();
  await controller.sendWhatsAppOtp({
    body: { phone: testPhone, purpose: "mobile_login" },
    ip: "192.0.2.2",
  }, response);
  assert.equal(response.statusCode, 503);
  assert.equal(cleanup.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(response.body), /OPENWA_API_KEY|wa_live_/);
});

test("signup delivery reports when the destination is not on WhatsApp", async (t) => {
  allowRateLimits(t);
  t.mock.method(User, "findOne", async () => makeVerifiedUser());
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => ({ _id: "challenge-id" }));
  const cleanup = t.mock.method(WhatsAppOtpChallenge, "deleteOne", async () => ({ deletedCount: 1 }));
  t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {
    const error = new Error("OTP request failed");
    error.status = 400;
    error.providerMessage = "This phone number is not registered on WhatsApp.";
    throw error;
  });
  const response = makeResponse();

  await controller.sendWhatsAppOtp({
    body: { phone: testPhone, purpose: "mobile_login" },
    ip: "192.0.2.2",
  }, response);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /active on WhatsApp/i);
  assert.equal(cleanup.mock.callCount(), 1);
});

test("unknown or unverified profile phones cannot authenticate through mobile login", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge();
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => challenge);
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(User, "findOne", async (query) => {
    assert.equal(query.isPhoneVerified, true);
    return null;
  });
  const issueSession = t.mock.method(authController, "issueSession", async () => ({ accessToken: "must-not-be-issued" }));
  const response = makeResponse();
  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "mobile_login" },
    ip: "192.0.2.1",
  }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(response.body.registrationToken, undefined);
  assert.equal(issueSession.mock.callCount(), 0);
});

test("account verification rejects requests without the restricted verification session", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge({
    purpose: "account_verification",
    userId: "64b000000000000000000001",
    verificationSessionId: "verification-jti",
  });
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  const gateway = t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  const response = makeResponse();
  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "account_verification" },
    ip: "192.0.2.1",
  }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(gateway.mock.callCount(), 0);
});

test("account verification saves the mobile fields and issues a normal session", async (t) => {
  allowRateLimits(t);
  const userId = "64b000000000000000000001";
  const challenge = makeChallenge({
    purpose: "account_verification",
    userId,
    verificationSessionId: "verification-jti",
  });
  const user = new User({
    _id: userId,
    email: "google@example.com",
    googleId: "google-subject",
    authenticationProviders: ["google"],
    role: "tenant",
    sessionVersion: 1,
    isPhoneVerified: true,
    phone: testPhone,
    mobile: testPhone,
    phoneVerifiedAt: new Date(),
    whatsappPhone: testPhone,
    whatsappPhoneVerifiedAt: new Date(),
  });
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.consumedAt instanceof Date, true);
    return challenge;
  });
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(User, "findOne", () => ({ select: async () => null }));
  t.mock.method(User, "findOneAndUpdate", async (query, update) => {
    assert.equal(query._id, userId);
    assert.deepEqual(update.$set, {
      phone: testPhone,
      mobile: testPhone,
      isPhoneVerified: true,
      phoneVerificationDeferred: false,
      phoneVerifiedAt: update.$set.phoneVerifiedAt,
      whatsappPhone: testPhone,
      whatsappPhoneVerifiedAt: update.$set.whatsappPhoneVerifiedAt,
    });
    assert.equal(update.$set.phoneVerifiedAt instanceof Date, true);
    assert.equal(update.$set.whatsappPhoneVerifiedAt instanceof Date, true);
    assert.equal(update.$addToSet.authenticationProviders, "whatsapp");
    return user;
  });
  t.mock.method(RefreshSession, "deleteMany", async () => ({ deletedCount: 0 }));
  t.mock.method(authController, "issueSession", async () => ({ accessToken: "full-session-token" }));
  const res = makeResponse();

  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "account_verification" },
    phoneVerification: { userId, jti: "verification-jti" },
    ip: "192.0.2.1",
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.token, "full-session-token");
  assert.equal(res.body.user.phone, testPhone);
  assert.equal(res.body.user.isPhoneVerified, true);
  assert.equal(res.body.user.phoneVerifiedAt instanceof Date, true);
});

test("a verified phone cannot be claimed by another account during replacement", async (t) => {
  allowRateLimits(t);
  const challenge = makeChallenge({
    purpose: "phone_change",
    userId: "64b000000000000000000001",
  });
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(User, "findOne", (query) => {
    if (query.challengeTokenHash) return Promise.resolve(challenge);
    return { select: async () => ({ _id: "64b000000000000000000003" }) };
  });
  const consume = t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => challenge);
  const response = makeResponse();
  await controller.verifyWhatsAppOtp({
    auth: { userId: "64b000000000000000000001" },
    body: { challengeToken, otp: "482915", purpose: "phone_change" },
    ip: "192.0.2.1",
  }, response);
  assert.equal(response.statusCode, 409);
  assert.equal(consume.mock.callCount(), 0);
});

test("manual signup phone verification issues a single-use password-creation token", async (t) => {
  allowRateLimits(t);
  const pendingId = new mongoose.Types.ObjectId();
  const challenge = makeChallenge({ purpose: "registration", pendingRegistrationId: pendingId });
  const registration = {
    _id: pendingId,
    registrationType: "manual",
    firstName: "Aarav",
    lastName: "Sharma",
    username: "aarav",
    email: "aarav@example.com",
    phone: testPhone,
    phoneVerifiedAt: null,
  };
  const registrationTokenHash = whatsappAuthService.hashToken("issued-registration-token");
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async () => challenge);
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  t.mock.method(PendingRegistration, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.phoneVerifiedAt instanceof Date, true);
    assert.match(update.$set.registrationTokenHash, /^[a-f0-9]{64}$/);
    return { ...registration, phoneVerifiedAt: new Date(), registrationTokenHash };
  });

  const response = makeResponse();
  await controller.verifyWhatsAppOtp({
    body: { challengeToken, otp: "482915", purpose: "registration" },
    ip: "192.0.2.1",
  }, response);
  assert.equal(response.body.phoneVerified, true);
  assert.equal(response.body.requiresPasswordCreation, true);
  assert.ok(response.body.registrationToken);
  assert.equal(response.body.token, undefined);
});
