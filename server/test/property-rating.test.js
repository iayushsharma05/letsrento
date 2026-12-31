const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const PropertyRating = require("../models/PropertyRating");
const {
  computeSummary,
  getPropertyRatings,
  upsertPropertyRating,
  deletePropertyRating,
} = require("../controllers/rating.controller");

const propertyId = new mongoose.Types.ObjectId().toString();
const ownerId = new mongoose.Types.ObjectId().toString();
const tenantId = new mongoose.Types.ObjectId().toString();

function makeRes() {
  return {
    code: 200,
    body: null,
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test("computeSummary calculates rounded average and 1-5 distribution accurately", async (t) => {
  t.mock.method(PropertyRating, "aggregate", async () => [
    { _id: 5, count: 3 },
    { _id: 4, count: 1 },
    { _id: 2, count: 1 },
  ]);
  const summary = await computeSummary(propertyId);
  assert.equal(summary.count, 5);
  assert.equal(summary.average, 4.2);
  assert.deepEqual(summary.distribution, { 1: 0, 2: 1, 3: 0, 4: 1, 5: 3 });
});

test("upsertPropertyRating rejects non-tenants, owners, tenants without confirmed deal, and invalid scores", async (t) => {
  const resOwnerRole = makeRes();
  await upsertPropertyRating(
    { auth: { userId: tenantId, activeRole: "owner" }, params: { id: propertyId }, body: { rating: 5 } },
    resOwnerRole
  );
  assert.equal(resOwnerRole.code, 403);

  for (const invalid of [0, 6, 3.5, "abc"]) {
    const res = makeRes();
    await upsertPropertyRating(
      { auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId }, body: { rating: invalid } },
      res
    );
    assert.equal(res.code, 400);
  }

  t.mock.method(Property, "findById", () => ({ select: () => ({ lean: async () => ({ _id: propertyId, owner: ownerId, status: "approved" }) }) }));
  const resSelf = makeRes();
  await upsertPropertyRating(
    { auth: { userId: ownerId, activeRole: "tenant" }, params: { id: propertyId }, body: { rating: 5 } },
    resSelf
  );
  assert.equal(resSelf.code, 403);

  // Block tenant without a confirmed deal.
  t.mock.method(Deal, "exists", async () => null);
  const resUnconfirmed = makeRes();
  await upsertPropertyRating(
    { auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId }, body: { rating: 5 } },
    resUnconfirmed
  );
  assert.equal(resUnconfirmed.code, 403);
  assert.match(resUnconfirmed.body.message, /confirmed deal/i);
});

test("getPropertyRatings marks requiresConfirmedDeal when tenant has no confirmed deal", async (t) => {
  t.mock.method(Property, "findById", () => ({ select: () => ({ lean: async () => ({ _id: propertyId, owner: ownerId, status: "approved" }) }) }));
  t.mock.method(PropertyRating, "aggregate", async () => []);
  t.mock.method(PropertyRating, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    populate() { return this; },
    lean: async () => [],
  }));
  t.mock.method(PropertyRating, "findOne", () => ({ lean: async () => null }));
  t.mock.method(Deal, "exists", async () => null);

  const res = makeRes();
  await getPropertyRatings({ auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.canRate, false);
  assert.equal(res.body.requiresConfirmedDeal, true);
});

test("upsertPropertyRating saves rating for tenant with confirmed deal and syncs summary on Property", async (t) => {
  t.mock.method(Property, "findById", () => ({ select: () => ({ lean: async () => ({ _id: propertyId, owner: ownerId, status: "approved" }) }) }));
  t.mock.method(Deal, "exists", async () => ({ _id: "deal1" }));
  t.mock.method(PropertyRating, "findOneAndUpdate", async (_filter, update) => ({
    _id: "r1",
    rating: update.$set.rating,
    comment: update.$set.comment,
    updatedAt: new Date("2026-12-30T08:00:00Z"),
  }));
  t.mock.method(PropertyRating, "aggregate", async () => [{ _id: 5, count: 1 }]);
  const updateProp = t.mock.method(Property, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(PropertyRating, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    populate() { return this; },
    lean: async () => [{
      _id: "r1",
      rating: 5,
      comment: "Super cozy PG!",
      tenant: { firstName: "Ayush", lastName: "Sharma", isPhoneVerified: true },
    }],
  }));

  const res = makeRes();
  await upsertPropertyRating(
    { auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId }, body: { rating: 5, comment: "  Super cozy PG!  " } },
    res
  );
  assert.equal(res.code, 200);
  assert.equal(res.body.summary.average, 5);
  assert.equal(res.body.summary.count, 1);
  assert.equal(res.body.myRating.rating, 5);
  assert.equal(res.body.myRating.comment, "Super cozy PG!");
  assert.equal(res.body.reviews[0].author.name, "Ayush Sharma");
  assert.equal(updateProp.mock.calls[0].arguments[1].$set.ratingAverage, 5);
});

test("deletePropertyRating removes tenant rating and refreshes Property summary", async (t) => {
  t.mock.method(PropertyRating, "findOneAndDelete", async () => ({ _id: "r1" }));
  t.mock.method(PropertyRating, "aggregate", async () => []);
  const updateProp = t.mock.method(Property, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(PropertyRating, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    populate() { return this; },
    lean: async () => [],
  }));

  const res = makeRes();
  await deletePropertyRating({ auth: { userId: tenantId, activeRole: "tenant" }, params: { id: propertyId } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.myRating, null);
  assert.equal(res.body.summary.count, 0);
  assert.equal(updateProp.mock.calls[0].arguments[1].$set.ratingAverage, 0);
});
