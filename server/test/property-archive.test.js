const { test } = require("node:test");
const assert = require("node:assert/strict");
const Property = require("../models/Property");
const User = require("../models/User");
const { archiveProperty } = require("../controllers/property.controller");

const response = () => ({
  status(code) { this.code = code; return this; },
  json(body) { this.body = body; },
});

test("archiving a listing hides it while preserving availability and existing records", async (t) => {
  const ownerId = "owner-id";
  const propertyId = "property-id";
  const listing = { _id: propertyId, owner: ownerId, status: "archived", isAvailable: true };
  t.mock.method(User, "findById", () => ({
    select: async () => ({ role: "owner", activeRole: "owner" }),
  }));
  const update = t.mock.method(Property, "findOneAndUpdate", async () => listing);
  const res = response();

  await archiveProperty({ auth: { userId: ownerId }, params: { id: propertyId } }, res);

  assert.equal(res.body.success, true);
  assert.match(res.body.message, /chats and deals have been kept/);
  assert.deepEqual(update.mock.calls[0].arguments[0], { _id: propertyId, owner: ownerId });
  assert.deepEqual(update.mock.calls[0].arguments[1], { $set: { status: "archived" } });
  assert.equal(listing.isAvailable, true);
});
