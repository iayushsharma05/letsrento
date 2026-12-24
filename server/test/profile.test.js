const { test } = require("node:test");
const assert = require("node:assert/strict");
const User = require("../models/User");
const { publicUser, updateProfile } = require("../controllers/auth.controller");
const { verifiedPhoneFilters } = require("../validations/profile");

const details = { firstName: "Test", lastName: "User", city: "Bengaluru" };
const contact = { username: "Test.User", phone: "90000 00000" };

function profile(t, overrides = {}) {
  const user = new User({ email: "sample@example.com", isVerified: true, ...overrides });
  t.mock.method(User, "findById", async () => user);
  const save = t.mock.method(user, "save", async () => user);
  const submit = async (body) => {
    const res = {
      code: 200,
      status(code) { this.code = code; return this; },
      json(data) { return { code: this.code, ...data }; },
    };
    return updateProfile({ auth: { userId: user._id }, body }, res);
  };
  return { user, submit, save };
}

test("profile completion alone does not replace mandatory phone verification", async (t) => {
  const { user, submit } = profile(t, {
    username: "test.user", phone: "+919000000000", ...details, city: "", isPhoneVerified: false,
  });
  assert.equal(publicUser(user).accountVerified, false);
  const result = await submit(details);
  assert.equal(result.user.profileComplete, true);
  assert.equal(result.user.accountVerified, false);
  user.activeRole = "owner";
  assert.equal(publicUser(user).accountVerified, false);
});

test("normal profile updates cannot add or replace the mobile number", async (t) => {
  const { user, submit, save } = profile(t, { ...details, username: "test.user", profileComplete: true, isPhoneVerified: true });
  assert.equal(publicUser(user).profileComplete, false);
  assert.equal(publicUser(user).accountVerified, false);
  assert.equal((await submit({ ...details, ...contact })).code, 400);
  assert.equal(user.phone, undefined);
  assert.equal(save.mock.callCount(), 0);
});

test("deferred Google users can complete their profile without adding an unverified phone", async (t) => {
  const { user, submit, save } = profile(t, {
    firstName: "Test",
    lastName: "User",
    username: "test.user",
    city: "",
    phoneVerificationDeferred: true,
    isPhoneVerified: false,
  });

  const result = await submit({ ...details, username: "test.user" });

  assert.equal(result.code, 200);
  assert.equal(result.user.profileComplete, true);
  assert.equal(result.user.phoneVerificationDeferred, true);
  assert.equal(result.user.isPhoneVerified, false);
  assert.equal(user.phone, undefined);
  assert.equal((await submit({ ...details, username: "test.user", phone: "+919000000000" })).code, 400);
  assert.equal(user.phone, undefined);
  assert.equal(save.mock.callCount(), 1);
});

test("invalid or duplicate details cannot complete a profile", async (t) => {
  const { submit, save } = profile(t, { username: "test.user", phone: "+919000000000", isPhoneVerified: true });
  assert.equal((await submit({ ...details, firstName: "" })).code, 400);
  assert.equal((await submit({ ...details, username: "test.user", phone: "123" })).code, 400);
  assert.equal((await submit({ ...details, ...contact, username: "bad name" })).code, 400);
  t.mock.method(User, "findOne", () => ({ select: async () => ({ username: "another_user" }) }));
  assert.equal((await submit({ ...details, ...contact, username: "other.user" })).code, 409);
  assert.equal(save.mock.callCount(), 0);
});

test("saving a profile cannot claim or replace an unconfirmed email", async (t) => {
  const { user, submit } = profile(t, { username: "test.user", phone: "+919000000000", isVerified: false });
  assert.equal((await submit({ ...details, email: "other@example.com" })).code, 400);
  const result = await submit({ ...details, isVerified: true, accountVerified: true });
  assert.equal(result.user.profileComplete, true);
  assert.equal(result.user.accountVerified, false);
  assert.equal(user.isVerified, false);
});

test("verified phone lookup matches legacy formatting but not a different number", () => {
  const filters = verifiedPhoneFilters("+919000000000");
  const matches = (value) => filters.some((filter) => {
    const condition = filter.phone || filter.mobile || filter.whatsappPhone;
    return condition.$in?.includes(value) || condition.$regex?.test(value);
  });

  for (const legacyFormat of [
    "+919000000000",
    "9000000000",
    "919000000000",
    "+91 90000 00000",
    "+91 (90000) 00000",
    "91-90000-00000",
  ]) {
    assert.equal(matches(legacyFormat), true, `${legacyFormat} should match`);
  }
  assert.equal(matches("+919000000001"), false);
});
