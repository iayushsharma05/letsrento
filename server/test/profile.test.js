const { test } = require("node:test");
const assert = require("node:assert/strict");
const User = require("../models/User");
const { publicUser, updateProfile } = require("../controllers/auth.controller");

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

test("email confirmation alone does not verify a new account", async (t) => {
  const { user, submit } = profile(t, {
    username: "test.user", phone: "+919000000000", ...details, city: "",
  });
  assert.equal(publicUser(user).accountVerified, false);
  const result = await submit(details);
  assert.equal(result.user.profileComplete, true);
  assert.equal(result.user.accountVerified, true);
  user.activeRole = "owner";
  assert.equal(publicUser(user).accountVerified, true);
});

test("a previously saved profile with missing contact details can finish verification", async (t) => {
  const { user, submit } = profile(t, { ...details, profileComplete: true });
  assert.equal(publicUser(user).profileComplete, false);
  assert.equal(publicUser(user).accountVerified, false);
  t.mock.method(User, "findOne", () => ({ select: async () => null }));
  const result = await submit({ ...details, ...contact });
  assert.equal(result.user.username, "test.user");
  assert.equal(result.user.phone, "+919000000000");
  assert.equal(user.mobile, user.phone);
  assert.equal(result.user.accountVerified, true);
});

test("invalid or duplicate details cannot complete a profile", async (t) => {
  const { submit, save } = profile(t);
  assert.equal((await submit(details)).code, 400);
  assert.equal((await submit({ ...details, ...contact, phone: "123" })).code, 400);
  assert.equal((await submit({ ...details, ...contact, username: "bad name" })).code, 400);
  t.mock.method(User, "findOne", () => ({ select: async () => ({ username: "another_user" }) }));
  assert.equal((await submit({ ...details, ...contact })).code, 409);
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
