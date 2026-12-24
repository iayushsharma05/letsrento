const { test } = require("node:test");
const assert = require("node:assert/strict");
const { OAuth2Client } = require("google-auth-library");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const WhatsAppOtpChallenge = require("../models/WhatsAppOtpChallenge");
const authController = require("../controllers/auth.controller");
const controller = require("../controllers/whatsappAuth.controller");
const whatsappAuthService = require("../services/whatsappAuth.service");
const whatsappOtpService = require("../services/whatsappOtp.service");

const phone = "+919876543210";
const challengeToken = "a".repeat(43);
const makeResponse = () => ({
  statusCode: 200,
  cookies: {},
  cleared: [],
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  cookie(name, value, options) { this.cookies[name] = { value, options }; },
  clearCookie(name, options) { this.cleared.push({ name, options }); },
});
const allowLimits = (t) => {
  t.mock.method(whatsappAuthService, "enforceWhatsAppSendLimits", async () => true);
  t.mock.method(whatsappAuthService, "enforceWhatsAppVerifyLimits", async () => true);
};
const verifiedUser = () => new User({
  _id: "64b000000000000000000001",
  firstName: "Aarav",
  lastName: "Sharma",
  username: "aarav",
  email: "aarav@example.com",
  phone,
  isPhoneVerified: true,
  phoneVerifiedAt: new Date(),
  authenticationProviders: ["whatsapp", "password"],
  password: "existing-hash",
  role: "tenant",
  activeRole: "tenant",
});

test("manual signup sends WhatsApp OTP without requiring email verification or a password", async (t) => {
  allowLimits(t);
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(PendingRegistration, "findOne", () => ({ select: async () => null }));
  t.mock.method(PendingRegistration, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.email, "aarav@example.com");
    assert.equal(update.$set.phone, phone);
    assert.equal(update.$set.registrationType, "manual");
    assert.equal(update.$set.passwordHash, undefined);
    return { _id: "pending-id" };
  });
  t.mock.method(WhatsAppOtpChallenge, "deleteMany", async () => ({ deletedCount: 0 }));
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.purpose, "registration");
    assert.equal(update.$set.pendingRegistrationId, "pending-id");
    assert.equal(update.$set.phone, undefined);
    return { _id: "challenge-id" };
  });
  const send = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const res = makeResponse();

  await controller.startManualRegistration({
    body: {
      firstName: "Aarav",
      lastName: "Sharma",
      username: "aarav",
      email: "aarav@example.com",
      phone: "9876543210",
      terms: true,
    },
    ip: "192.0.2.1",
  }, res);

  assert.equal(res.statusCode, 202);
  assert.ok(res.body.challengeToken);
  assert.equal(send.mock.callCount(), 1);
});

test("verified manual signup creates account only after a one-use registration token and password", async (t) => {
  const pending = {
    _id: "64b000000000000000000010",
    registrationType: "manual",
    registrationTokenHash: whatsappAuthService.hashToken(challengeToken),
    registrationTokenExpiresAt: new Date(Date.now() + 60_000),
    phoneVerifiedAt: new Date(),
    firstName: "Aarav",
    lastName: "Sharma",
    username: "aarav",
    email: "aarav@example.com",
    phone,
  };
  t.mock.method(PendingRegistration, "findOne", async () => pending);
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(PendingRegistration, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.consumedAt instanceof Date, true);
    assert.notEqual(update.$set.passwordHash, "a sufficiently long password");
    return { ...pending, ...update.$set };
  });
  t.mock.method(PendingRegistration, "deleteOne", async () => ({ deletedCount: 1 }));
  let createdUser;
  t.mock.method(User.prototype, "save", async function save() { createdUser = this; return this; });
  t.mock.method(authController, "issueSession", async () => ({ accessToken: "created-account-token" }));
  const res = makeResponse();

  await controller.completeManualRegistration({
    body: {
      registrationToken: challengeToken,
      password: "a sufficiently long password",
      confirmPassword: "a sufficiently long password",
      role: "admin",
    },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.token, "created-account-token");
  assert.equal(createdUser.isPhoneVerified, true);
  assert.equal(createdUser.isVerified, false);
  assert.notEqual(createdUser.role, "admin");
  assert.notEqual(createdUser.password, "a sufficiently long password");
});

test("unknown password-reset numbers get a generic response and no OTP is sent", async (t) => {
  allowLimits(t);
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.purpose, "forgot_password");
    assert.equal(update.$set.userId, null);
    return { _id: "challenge-id" };
  });
  const send = t.mock.method(whatsappOtpService, "sendWhatsAppOTP", async () => {});
  const res = makeResponse();

  await controller.startPasswordReset({ body: { phone }, ip: "192.0.2.1" }, res);

  assert.equal(res.statusCode, 202);
  assert.match(res.body.message, /if this number can be used/i);
  assert.equal(send.mock.callCount(), 0);
});

test("verified password-reset OTP issues only a short-lived reset token", async (t) => {
  allowLimits(t);
  const challenge = {
    _id: "challenge-id",
    challengeTokenHash: whatsappAuthService.hashToken(challengeToken),
    phone,
    purpose: "forgot_password",
    userId: "64b000000000000000000001",
    attempts: 0,
    expiresAt: new Date(Date.now() + 60_000),
  };
  t.mock.method(WhatsAppOtpChallenge, "findOne", async () => challenge);
  t.mock.method(whatsappOtpService, "verifyWhatsAppOTP", async () => true);
  const saveReset = t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (_query, update) => {
    assert.equal(update.$set.verifiedAt instanceof Date, true);
    assert.match(update.$set.resetTokenDigest, /^[a-f0-9]{64}$/);
    assert.ok(update.$set.resetTokenExpiresAt > update.$set.verifiedAt);
    return { ...challenge, ...update.$set };
  });
  const res = makeResponse();

  await controller.verifyPasswordReset({
    body: { challengeToken, otp: "482915" },
    ip: "192.0.2.1",
  }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(res.body.resetToken);
  assert.equal(saveReset.mock.callCount(), 1);
});

test("password reset consumes its token and revokes all refresh sessions", async (t) => {
  const resetToken = "b".repeat(43);
  const user = verifiedUser();
  t.mock.method(WhatsAppOtpChallenge, "findOneAndUpdate", async (query, update) => {
    assert.equal(query.resetTokenDigest, whatsappAuthService.hashToken(resetToken));
    assert.equal(query.purpose, "forgot_password");
    assert.equal(update.$set.consumedAt instanceof Date, true);
    return { userId: user._id };
  });
  t.mock.method(User, "findOneAndUpdate", async (_query, update) => {
    assert.notEqual(update.$set.password, "a new strong password");
    assert.equal(update.$inc.sessionVersion, 1);
    return user;
  });
  const revoke = t.mock.method(RefreshSession, "deleteMany", async () => ({ deletedCount: 2 }));
  const res = makeResponse();

  await controller.completePasswordReset({
    body: { resetToken, password: "a new strong password", confirmPassword: "a new strong password" },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.message, /sign in/i);
  assert.equal(revoke.mock.callCount(), 1);
  assert.deepEqual(res.cleared.map(({ name }) => name).sort(), ["letsrento_csrf", "letsrento_refresh", "letsrento_session"]);
});

test("Google signup creates a profile-completion session and defers phone verification", async (t) => {
  const previousSecrets = {
    access: process.env.JWT_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
  };
  const previousClientId = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = "test-google-client";
  process.env.JWT_SECRET = "test-google-access-secret-long-enough";
  process.env.JWT_REFRESH_SECRET = "test-google-refresh-secret-long-enough";
  t.after(() => {
    if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousClientId;
    if (previousSecrets.access === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecrets.access;
    if (previousSecrets.refresh === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousSecrets.refresh;
  });
  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async () => ({
    getPayload: () => ({
      sub: "google-subject",
      email: "aarav@example.com",
      email_verified: true,
      given_name: "Aarav",
      family_name: "Sharma",
      picture: "https://example.test/photo.png",
    }),
  }));
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(User, "exists", async () => false);
  t.mock.method(PendingRegistration, "findOne", () => ({ select: async () => null }));
  const saveUser = t.mock.method(User.prototype, "save", async function () { return this; });
  t.mock.method(RefreshSession, "create", async () => ({}));
  const res = makeResponse();

  await authController.googleSignIn({ body: { credential: "google-id-token" } }, res);

  assert.equal(res.body.registrationRequired, undefined);
  assert.equal(typeof res.body.token, "string");
  assert.equal(res.body.user.profilePicture, "https://example.test/photo.png");
  assert.equal(res.body.user.isPhoneVerified, false);
  assert.equal(res.body.user.phoneVerificationDeferred, true);
  assert.equal(res.body.needsProfile, true);
  assert.equal(res.body.redirectTo, "/complete-profile");
  assert.equal(saveUser.mock.callCount(), 1);
});

test("Indian number formats normalize to one OpenWA recipient", () => {
  const { formatPhone } = whatsappOtpService;
  assert.equal(formatPhone("9876543210"), "919876543210");
  assert.equal(formatPhone("919876543210"), "919876543210");
  assert.equal(formatPhone("+919876543210"), "919876543210");
});

test("OpenWA requests trim a trailing slash from the configured base URL", async (t) => {
  const names = ["OPENWA_BASE_URL", "OPENWA_APP_SLUG", "OPENWA_API_KEY"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.OPENWA_BASE_URL = "https://openwa.example/";
  process.env.OPENWA_APP_SLUG = "letsrento";
  process.env.OPENWA_API_KEY = "test-key";
  const fetch = t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url, "https://openwa.example/api/v1/apps/letsrento/send-otp");
    assert.equal(options.headers["x-api-key"], "test-key");
    assert.equal(JSON.parse(options.body).phone, "919876543210");
    return { ok: true, json: async () => ({ ok: true, expiresIn: 300 }) };
  });

  const result = await whatsappOtpService.sendWhatsAppOTP("+919876543210");

  assert.equal(result.success, true);
  assert.equal(fetch.mock.callCount(), 1);
});

test("OpenWA incorrect OTP responses are treated as failed attempts", async (t) => {
  const names = ["OPENWA_BASE_URL", "OPENWA_APP_SLUG", "OPENWA_API_KEY"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.OPENWA_BASE_URL = "https://openwa.example";
  process.env.OPENWA_APP_SLUG = "letsrento";
  process.env.OPENWA_API_KEY = "test-key";
  t.mock.method(global, "fetch", async () => ({
    ok: false,
    status: 400,
    json: async () => ({ ok: false, verified: false, error: "Invalid OTP." }),
  }));

  assert.equal(await whatsappOtpService.verifyWhatsAppOTP(phone, "111111"), false);
});

test("OpenWA missing or expired OTP responses require a resend", async (t) => {
  const names = ["OPENWA_BASE_URL", "OPENWA_APP_SLUG", "OPENWA_API_KEY"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.OPENWA_BASE_URL = "https://openwa.example";
  process.env.OPENWA_APP_SLUG = "letsrento";
  process.env.OPENWA_API_KEY = "test-key";
  t.mock.method(global, "fetch", async () => ({
    ok: false,
    status: 400,
    json: async () => ({ ok: false, verified: false, error: "OTP not found or already used." }),
  }));

  await assert.rejects(
    whatsappOtpService.verifyWhatsAppOTP(phone, "482915"),
    { name: "OtpExpiredError" }
  );
});
