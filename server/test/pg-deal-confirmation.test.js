const { test } = require("node:test");
const assert = require("node:assert/strict");
const Deal = require("../models/Deal");
const Notification = require("../models/Notification");
const Property = require("../models/Property");
const { confirmDeal } = require("../controllers/deal.controller");

test("confirming a four-person group reserves two three-person rooms atomically", async (t) => {
  const capacityInventory = [{ capacity: 3, totalRooms: 3, availableRooms: 3 }];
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
    sharingType: "quadruple",
    roomCapacity: 3,
    roomsRequested: 2,
  };

  let propertyLookups = 0;
  t.mock.method(Property, "findById", () => {
    if (propertyLookups++ === 0) return property;
    return { select: async () => ({ roomCapacities: capacityInventory }) };
  });
  const updateProperty = t.mock.method(Property, "updateOne", async (filter, update) => {
    if (update.$inc?.["roomCapacities.$.availableRooms"]) {
      assert.equal(filter.roomCapacities.$elemMatch.capacity, 3);
      assert.equal(filter.roomCapacities.$elemMatch.availableRooms.$gte, 2);
      assert.equal(update.$inc["roomCapacities.$.availableRooms"], -2);
      capacityInventory[0].availableRooms -= 2;
    }
    return { modifiedCount: 1 };
  });
  t.mock.method(Deal, "findOne", async () => deal);
  t.mock.method(Deal, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(Notification, "create", async () => ({}));

  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await confirmDeal({ auth: { userId: "renter-id" }, params: { propertyId: "property-id" } }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.deal.roomsRequested, 2);
  assert.equal(capacityInventory[0].availableRooms, 1);
  assert.equal(updateProperty.mock.calls[0].arguments[1].$inc["roomCapacities.$.availableRooms"], -2);
});
