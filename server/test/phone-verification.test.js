const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const authController = require("../controllers/auth.controller");
const authenticate = require("../middleware/auth.middleware");
const authenticatePhoneVerification = require("../middleware/phoneVerification.middleware");
const { hasValidCsrfToken } = require("../services/csrf.service");

const testUser = () => new User({
  _id: "64b000000000000000000001",
  firstName: "Aarav",
  lastName: "Sharma",
  username: "aarav",
  email: "aarav@example.com",
  role: "tenant",
  activeRole: "tenant",
  sessionVersion: 0,
  isVerified: true,
});

const mockEnvironment = (t) => {
  const previous = {
    jwt: process.env.JWT_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
  };
  process.env.JWT_SECRET = "test-jwt-secret-that-is-long-enough";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough";
  t.after(() => {
    if (previous.jwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous.jwt;
    if (previous.refresh === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previous.refresh;
  });
};

const response = () => ({
  statusCode: 200,
  cookies: {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  cookie(name, value, options) { this.cookies[name] = { value, options }; },
  clearCookie(name) { delete this.cookies[name]; },
});

test("password login for an unverified account issues only a restricted token", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  user.password = await bcrypt.hash("correct horse battery", 4);
  t.mock.method(User, "findOne", async () => user);
  t.mock.method(user, "save", async () => user);
  const res = response();

  await authController.login({ body: { identifier: user.email, password: "correct horse battery" } }, res);

  assert.equal(res.body.verificationRequired, true);
  assert.equal(res.body.token, undefined);
  assert.equal(res.cookies.letsrento_refresh, undefined);
  const payload = jwt.verify(res.body.verificationToken, process.env.JWT_SECRET);
  assert.equal(payload.type, "phone_verification");
  assert.equal(payload.userId, user._id.toString());
});

test("protected routes reject regular tokens until phone verification", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  t.mock.method(User, "findById", () => ({
    select() {
      return { lean: async () => user };
    },
  }));
  const accessToken = jwt.sign({ userId: user._id.toString(), sessionVersion: 0 }, process.env.JWT_SECRET);
  const res = response();
  let passed = false;

  await authenticate({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "GET",
  }, res, () => { passed = true; });

  assert.equal(passed, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.verificationRequired, true);
  assert.equal(jwt.verify(res.body.verificationToken, process.env.JWT_SECRET).type, "phone_verification");
});

test("deferred Google accounts can use protected routes before optional phone verification", async (t) => {
  mockEnvironment(t);
  const user = { ...testUser().toObject(), phoneVerificationDeferred: true };
  t.mock.method(User, "findById", () => ({
    select() {
      return { lean: async () => user };
    },
  }));
  const accessToken = jwt.sign({ userId: user._id.toString(), sessionVersion: 0 }, process.env.JWT_SECRET);
  const res = response();
  let passed = false;

  await authenticate({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "GET",
  }, res, () => { passed = true; });

  assert.equal(passed, true);
  assert.equal(res.statusCode, 200);
});

test("the restricted token cannot access protected routes but is scoped to the verification endpoint", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  const verificationToken = jwt.sign({
    userId: user._id.toString(),
    sessionVersion: 0,
    type: "phone_verification",
    jti: "verification-session",
  }, process.env.JWT_SECRET, { expiresIn: "10m" });
  const blocked = response();
  await authenticate({ headers: { authorization: `Bearer ${verificationToken}` }, method: "GET" }, blocked, () => {});
  assert.equal(blocked.statusCode, 401);

  t.mock.method(User, "findById", () => ({
    select() {
      return { lean: async () => ({ ...user.toObject(), _id: user._id }) };
    },
  }));
  const allowed = response();
  let passed = false;
  await authenticatePhoneVerification({
    headers: { authorization: `Bearer ${verificationToken}` },
  }, allowed, () => { passed = true; });
  assert.equal(passed, true);
});

test("an unverified signed-in account can create only a restricted onboarding verification token", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  user.isPhoneVerified = false;
  t.mock.method(User, "findById", async () => user);
  const accessToken = jwt.sign({
    userId: user._id.toString(),
    sessionVersion: 0,
  }, process.env.JWT_SECRET, { expiresIn: "15m" });
  const res = response();

  await authController.createOnboardingPhoneVerificationSession({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "POST",
  }, res);

  assert.equal(res.statusCode, 200);
  const payload = jwt.verify(res.body.verificationToken, process.env.JWT_SECRET);
  assert.equal(payload.type, "phone_verification");
  assert.equal(payload.userId, user._id.toString());
  assert.equal(res.body.token, undefined);
});

test("verified, admin, and stale sessions cannot start onboarding phone verification", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  user.isPhoneVerified = true;
  const accessToken = jwt.sign({
    userId: user._id.toString(),
    sessionVersion: 0,
  }, process.env.JWT_SECRET);
  t.mock.method(User, "findById", async () => user);
  const verified = response();
  await authController.createOnboardingPhoneVerificationSession({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "POST",
  }, verified);
  assert.equal(verified.statusCode, 409);

  user.isPhoneVerified = false;
  user.role = "admin";
  const admin = response();
  await authController.createOnboardingPhoneVerificationSession({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "POST",
  }, admin);
  assert.equal(admin.statusCode, 403);

  user.role = "tenant";
  user.sessionVersion = 1;
  const stale = response();
  await authController.createOnboardingPhoneVerificationSession({
    headers: { authorization: `Bearer ${accessToken}` },
    method: "POST",
  }, stale);
  assert.equal(stale.statusCode, 401);
});

test("refresh rotation preserves the original absolute session expiry", async (t) => {
  mockEnvironment(t);
  const user = testUser();
  const originalExpiry = new Date(Date.now() + 9 * 24 * 60 * 60 * 1000);
  const expectedTokenHash = await bcrypt.hash("previous refresh token", 4);
  t.mock.method(RefreshSession, "findOne", async () => ({ expiresAt: originalExpiry }));
  t.mock.method(RefreshSession, "findOneAndUpdate", async (query, update) => {
    assert.equal(query.tokenHash, expectedTokenHash);
    assert.deepEqual(Object.keys(update.$set), ["tokenHash"]);
    return {};
  });
  const res = response();
  const authenticatedAt = Date.now() - 60_000;

  const tokens = await authController.issueSession(
    user,
    res,
    "existing-session",
    expectedTokenHash,
    authenticatedAt
  );
  const refresh = jwt.verify(tokens.refreshToken, process.env.JWT_REFRESH_SECRET);

  assert.ok(refresh.exp - refresh.iat <= 9 * 24 * 60 * 60);
  assert.ok(refresh.exp - refresh.iat >= 8 * 24 * 60 * 60);
  assert.equal(refresh.authTime, authenticatedAt);
  assert.ok(res.cookies.letsrento_csrf.value);
});

test("CSRF validation requires a matching double-submit token", () => {
  const valid = { cookies: { letsrento_csrf: "csrf-value" }, get: () => "csrf-value" };
  const invalid = { cookies: { letsrento_csrf: "csrf-value" }, get: () => "other-value" };
  assert.equal(hasValidCsrfToken(valid), true);
  assert.equal(hasValidCsrfToken(invalid), false);
});
