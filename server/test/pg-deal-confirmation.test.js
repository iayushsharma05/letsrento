const { test } = require("node:test");
const assert = require("node:assert/strict");
const Deal = require("../models/Deal");
const Notification = require("../models/Notification");
const Property = require("../models/Property");
const { confirmDeal } = require("../controllers/deal.controller");

test("confirming a shared PG offer reserves one sharing slot instead of a whole group", async (t) => {
  const capacityInventory = [{
    capacity: 3,
    totalRooms: 2,
    availableRooms: 2,
    emptyRooms: 2,
    partialOccupancies: [],
  }];
  const property = {
    _id: "property-id",
    owner: { toString: () => "owner-id" },
    isAvailable: true,
    propertyType: "PG",
    roomCapacities: capacityInventory,
  };
  const deal = {
    _id: "deal-id",
    status: "accepted",
    ownerAccepted: true,
    sharingType: "double",
    roomCapacity: 3,
    inventoryMode: "shared_slot",
  };

  let propertyLookups = 0;
  t.mock.method(Property, "findById", () => {
    if (propertyLookups++ === 0) return property;
    return { select: async () => ({ roomCapacities: capacityInventory }) };
  });
  const updateProperty = t.mock.method(Property, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(Deal, "findOne", async () => deal);
  t.mock.method(Deal, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(Notification, "create", async () => ({}));

  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await confirmDeal({ auth: { userId: "renter-id" }, params: { propertyId: "property-id" } }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.deal.roomsRequested, undefined);
  assert.equal(res.body.message, "Deal confirmed. The selected sharing spot was reserved.");
  assert.ok(updateProperty.mock.calls[0].arguments[0].$expr);
  assert.ok(Array.isArray(updateProperty.mock.calls[0].arguments[1]));
  assert.equal(updateProperty.mock.calls[0].arguments[1][0].$set.roomCapacities.$map.input.$ifNull[0], "$roomCapacities");
});
