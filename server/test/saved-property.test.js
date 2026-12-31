const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Property = require("../models/Property");
const SavedProperty = require("../models/SavedProperty");
const { getSavedIds, toggleSavedProperty } = require("../controllers/savedProperty.controller");

const propertyId = new mongoose.Types.ObjectId().toString();
const ownerId = new mongoose.Types.ObjectId().toString();
const tenantId = new mongoose.Types.ObjectId().toString();

const makeRes = () => ({
  code: 200,
  body: null,
  status(c) { this.code = c; return this; },
  json(b) { this.body = b; return this; },
});

test("toggleSavedProperty blocks owners and non-tenant roles", async (t) => {
  const resOwnerRole = makeRes();
  await toggleSavedProperty({ auth: { userId: tenantId, activeRole: "owner" }, params: { id: propertyId } }, resOwnerRole);
  assert.equal(resOwnerRole.code, 403);

  t.mock.method(Property, "findById", () => ({
    select: () => ({ lean: async () => ({ _id: propertyId, owner: ownerId, status: "approved" }) }),
  }));
  const resOwn = makeRes();
  await toggleSavedProperty({ auth: { userId: ownerId, activeRole: "tenant" }, params: { id: propertyId } }, resOwn);
  assert.equal(resOwn.code, 403);
});

test("toggleSavedProperty likes and unlikes atomically and updates savedCount", async (t) => {
  t.mock.method(Property, "findById", () => ({
    select: () => ({ lean: async () => ({ _id: propertyId, owner: ownerId, status: "approved" }) }),
  }));
  const updateProp = t.mock.method(Property, "updateOne", async () => ({ modifiedCount: 1 }));

  // Like
  t.mock.method(SavedProperty, "findOneAndDelete", async () => null);
  t.mock.method(SavedProperty, "create", async () => ({}));
  t.mock.method(SavedProperty, "countDocuments", async () => 1);
  const resLike = makeRes();
  await toggleSavedProperty({ auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId } }, resLike);
  assert.equal(resLike.code, 200);
  assert.equal(resLike.body.liked, true);
  assert.equal(resLike.body.savedCount, 1);
  assert.equal(updateProp.mock.calls[0].arguments[1].$set.savedCount, 1);

  // Unlike
  t.mock.method(SavedProperty, "findOneAndDelete", async () => ({ _id: "saved1" }));
  t.mock.method(SavedProperty, "countDocuments", async () => 0);
  const resUnlike = makeRes();
  await toggleSavedProperty({ auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId } }, resUnlike);
  assert.equal(resUnlike.code, 200);
  assert.equal(resUnlike.body.liked, false);
  assert.equal(resUnlike.body.savedCount, 0);
});

test("getSavedIds returns liked property IDs for tenants", async (t) => {
  t.mock.method(SavedProperty, "find", () => ({
    select: () => ({ lean: async () => [{ property: propertyId }] }),
  }));
  const res = makeRes();
  await getSavedIds({ auth: { userId: tenantId, activeRole: "tenant" } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.savedIds, [propertyId]);
});
