const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Notification = require("../models/Notification");
const Property = require("../models/Property");
const { acceptOffer, cancelDeal } = require("../controllers/deal.controller");
const { addOfflinePgBooking, cancelOfflinePgBooking } = require("../controllers/property.controller");

function response() {
  return {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function reservationFromPipeline(update) {
  return update[0].$set.physicalRooms.$map.in.$cond[1]
    .$mergeObjects[1].bookings.$concatArrays[1][0].$literal;
}

test("owner acceptance allocates one available bed and confirms the PG booking once", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const renter = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const dealId = new mongoose.Types.ObjectId();
  const room = {
    _id: new mongoose.Types.ObjectId(),
    roomNumber: "101",
    roomTypeId: "double",
    sharingType: "double",
    capacity: 2,
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    isAvailable: true,
    roomTypes: [{ sharingType: "double", capacity: 2, totalRooms: 1, rent: 8000, securityDeposit: 10000 }],
    physicalRooms: [room],
  };
  const deal = {
    _id: dealId,
    property: propertyId,
    renter,
    status: "pending",
    offerAmount: 8000,
    securityDeposit: 10000,
    sharingType: "double",
    roomTypeId: "double",
    inventoryMode: "physical_room",
  };

  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));
  t.mock.method(Property, "findById", async () => property);
  const updateProperty = t.mock.method(Property, "updateOne", async (_filter, update) => {
    const booking = reservationFromPipeline(update);
    room.bookings.push(booking);
    return { modifiedCount: 1 };
  });
  t.mock.method(Deal, "findOne", async () => deal);
  const updateDeal = t.mock.method(Deal, "updateOne", async (_filter, update) => {
    Object.assign(deal, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(Notification, "create", async () => ({}));

  const res = response();
  await acceptOffer({
    auth: { userId: String(owner), activeRole: "owner" },
    params: { propertyId: String(propertyId) },
    body: { renter: String(renter) },
  }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.deal.status, "confirmed");
  assert.equal(res.body.deal.bookingSource, "ONLINE");
  assert.equal(res.body.deal.roomNumber, "101");
  assert.equal(res.body.deal.bedNumber, 1);
  assert.equal(room.bookings[0].bedNumber, 1);
  assert.equal(updateProperty.mock.calls[0].arguments[0].$expr.$let.vars.selectedRoom.$arrayElemAt[1], 0);
  assert.equal(updateDeal.mock.calls[0].arguments[0].status, "pending");

  const repeated = response();
  await acceptOffer({
    auth: { userId: String(owner), activeRole: "owner" },
    params: { propertyId: String(propertyId) },
    body: { renter: String(renter) },
  }, repeated);
  assert.equal(repeated.statusCode, 400);
  assert.equal(room.bookings.length, 1);
});

test("tenant cancellation releases the online bed and cancels the deal transactionally", async (t) => {
  const renter = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const dealId = new mongoose.Types.ObjectId();
  const deal = {
    _id: dealId,
    property: propertyId,
    renter,
    status: "confirmed",
    inventoryMode: "physical_room",
    bookingSource: "ONLINE",
    pgBookingId: "booking-123",
    roomNumber: "101",
    bedNumber: 1,
  };
  let transactionCount = 0;
  let ended = false;
  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => {
      transactionCount += 1;
      return callback();
    },
    endSession: async () => { ended = true; },
  }));
  t.mock.method(Property, "findById", async () => ({ _id: propertyId }));
  t.mock.method(Deal, "findOne", async () => deal);
  const updateProperty = t.mock.method(Property, "updateOne", async () => ({ modifiedCount: 1 }));
  const updateDeal = t.mock.method(Deal, "updateOne", async (_filter, update) => {
    Object.assign(deal, update.$set);
    return { modifiedCount: 1 };
  });

  const res = response();
  await cancelDeal({
    auth: { userId: String(renter), activeRole: "tenant" },
    params: { propertyId: String(propertyId) },
  }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.deal.status, "cancelled");
  assert.equal(updateProperty.mock.calls[0].arguments[0].physicalRooms.$elemMatch.bookings.$elemMatch.bookingId, "booking-123");
  assert.equal(updateDeal.mock.calls[0].arguments[0].status, "confirmed");
  assert.equal(transactionCount, 1);
  assert.equal(ended, true);
});

test("owner offline booking allocates a chosen bed and cancellation restores it", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const room = {
    _id: new mongoose.Types.ObjectId(),
    roomNumber: "201",
    roomTypeId: "triple",
    sharingType: "triple",
    capacity: 3,
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    isAvailable: true,
    roomTypes: [{ sharingType: "triple", capacity: 3, totalRooms: 1, rent: 6000, securityDeposit: 0 }],
    physicalRooms: [room],
  };
  t.mock.method(require("../models/User"), "findById", () => ({
    select: async () => ({ activeRole: "owner", role: "owner" }),
  }));
  let propertyReads = 0;
  t.mock.method(Property, "findOne", () => {
    propertyReads += 1;
    return propertyReads % 2 === 1 ? Promise.resolve(property) : { lean: async () => property };
  });
  const updateProperty = t.mock.method(Property, "updateOne", async (_filter, update) => {
    if (update[0].$set.physicalRooms.$map.in.$cond) {
      room.bookings.push(reservationFromPipeline(update));
    } else {
      const bookingId = update[0].$set.physicalRooms.$map.in.$mergeObjects[1].bookings.$map.in.$cond[0]
        .$and[0].$eq[1];
      const booking = room.bookings.find((item) => item.bookingId === bookingId);
      booking.status = "cancelled";
      booking.cancelledAt = new Date();
    }
    return { modifiedCount: 1 };
  });

  const added = response();
  await addOfflinePgBooking({
    auth: { userId: String(owner) },
    params: { id: String(propertyId) },
    body: { sharingType: "triple", roomNumber: "201", bedNumber: 2, occupantName: "Renter" },
  }, added);
  assert.equal(added.statusCode, 201);
  assert.equal(added.body.booking.source, "OFFLINE");
  assert.equal(added.body.booking.bedNumber, 2);
  assert.equal(room.bookings[0].status, "active");

  const cancelled = response();
  await cancelOfflinePgBooking({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), bookingId: added.body.booking.bookingId },
  }, cancelled);
  assert.equal(cancelled.body.success, true);
  assert.equal(room.bookings[0].status, "cancelled");
  assert.equal(updateProperty.mock.calls.length, 2);
  assert.equal(updateProperty.mock.calls[1].arguments[0].physicalRooms.$elemMatch.bookings.$elemMatch.source, "OFFLINE");
});
