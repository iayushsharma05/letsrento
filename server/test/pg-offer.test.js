const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Notification = require("../models/Notification");
const Property = require("../models/Property");
const { createOffer } = require("../controllers/deal.controller");

test("a renter can bargain on PG rent while the configured security deposit is retained", async (t) => {
  const renter = new mongoose.Types.ObjectId();
  const owner = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const property = {
    _id: propertyId,
    owner,
    isAvailable: true,
    propertyType: "PG",
    roomTypes: [
      { sharingType: "single", capacity: 1, rent: 15000, securityDeposit: 3000 },
      { sharingType: "double", capacity: 2, rent: 7500, securityDeposit: 3000 },
    ],
    physicalRooms: [{
      roomNumber: "101",
      roomTypeId: null,
      sharingType: null,
      capacity: 0,
      manualBlocked: false,
      blockedBeds: [],
      bookings: [],
    }],
  };
  t.mock.method(Property, "findById", async () => property);
  const saveOffer = t.mock.method(Deal, "findOneAndUpdate", async (_filter, update) => ({ ...update.$set }));
  t.mock.method(Notification, "create", async () => ({}));

  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await createOffer({
    auth: { userId: String(renter), activeRole: "tenant" },
    params: { propertyId: String(propertyId) },
    body: { sharingType: "double", roomTypeId: "double", offerAmount: "6800" },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(saveOffer.mock.calls[0].arguments[1].$set.offerAmount, 6800);
  assert.equal(saveOffer.mock.calls[0].arguments[1].$set.securityDeposit, 3000);
  assert.equal(saveOffer.mock.calls[0].arguments[1].$set.sharingType, "double");
});
