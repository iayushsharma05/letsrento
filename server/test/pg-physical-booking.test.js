const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Notification = require("../models/Notification");
const Property = require("../models/Property");
const { acceptOffer, confirmDeal, cancelDeal } = require("../controllers/deal.controller");
const {
  addOfflinePgBooking,
  cancelOfflinePgBooking,
  getPgRoomInventory,
  renamePgRoom,
  setPgRoomBlocked,
  setPgBedBlocked,
  createProperty,
} = require("../controllers/property.controller");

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

test("authorized room inventory endpoint returns the selected PG", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const room = { roomNumber: "401", capacity: 0, sharingType: null, bookings: [] };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    physicalRooms: [room],
    toObject: () => ({ _id: propertyId, propertyType: "PG", physicalRooms: [room] }),
  };
  t.mock.method(require("../models/User"), "findById", () => ({
    select: async () => ({ activeRole: "owner", role: "owner" }),
  }));
  t.mock.method(Property, "findById", async () => property);

  const res = response();
  await getPgRoomInventory({ auth: { userId: String(owner) }, params: { id: String(propertyId) } }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.property._id, propertyId);
  assert.deepEqual(res.body.property.physicalRooms, [room]);
});

test("owner acceptance allocates one available bed and confirms the PG booking once", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const renter = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const dealId = new mongoose.Types.ObjectId();
  const room = {
    _id: new mongoose.Types.ObjectId(),
    roomNumber: "101",
    roomTypeId: null,
    sharingType: null,
    capacity: 0,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    pgTotalRooms: 1,
    isAvailable: true,
    roomTypes: [{ sharingType: "double", capacity: 2, totalRooms: 0, rent: 8000, securityDeposit: 10000 }],
    physicalRooms: [room],
  };
  const deal = {
    _id: dealId,
    property: propertyId,
    renter,
    status: "pending",
    offerAmount: 7000,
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
    room.roomTypeId = "double";
    room.sharingType = "double";
    room.capacity = 2;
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
  assert.equal(res.body.deal.offerAmount, 7000);
  assert.equal(res.body.deal.bookingSource, "ONLINE");
  assert.equal(res.body.deal.roomNumber, "101");
  assert.equal(res.body.deal.bedNumber, 1);
  assert.equal(room.bookings[0].bedNumber, 1);
  assert.equal(room.sharingType, "double");
  assert.equal(room.capacity, 2);
  assert.equal(updateProperty.mock.calls[0].arguments[0].$expr.$let.vars.selectedRoom.$arrayElemAt[1], 0);
  assert.equal(updateProperty.mock.calls[0].arguments[2].updatePipeline, true);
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

test("tenant confirmation migrates accepted dynamic PG offers to physical bed allocation", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const renter = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const dealId = new mongoose.Types.ObjectId();
  const room = {
    roomNumber: "101",
    capacity: 0,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    isAvailable: true,
    roomTypes: [{ sharingType: "single", capacity: 1, rent: 14000, securityDeposit: 3000 }],
    physicalRooms: [room],
  };
  const deal = {
    _id: dealId,
    property: propertyId,
    renter,
    status: "accepted",
    ownerAccepted: true,
    offerAmount: 14000,
    securityDeposit: 3000,
    sharingType: "single",
    roomCapacity: 1,
    inventoryMode: "shared_slot",
  };

  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));
  t.mock.method(Property, "findById", async () => property);
  const updateProperty = t.mock.method(Property, "updateOne", async (_filter, update) => {
    const booking = reservationFromPipeline(update);
    room.roomTypeId = "single";
    room.sharingType = "single";
    room.capacity = 1;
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
  await confirmDeal({ auth: { userId: String(renter) }, params: { propertyId: String(propertyId) } }, res);

  assert.equal(res.body.success, true);
  assert.equal(res.body.deal.status, "confirmed");
  assert.equal(res.body.deal.roomNumber, "101");
  assert.equal(res.body.deal.bedNumber, 1);
  assert.equal(res.body.deal.bookingSource, "ONLINE");
  assert.equal(room.bookings.length, 1);
  assert.equal(updateProperty.mock.calls[0].arguments[2].session != null, true);
  assert.equal(updateDeal.mock.calls[0].arguments[0].status, "accepted");
});

test("PG listing creation takes one total room count and initializes every room unassigned", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  t.mock.method(require("../models/User"), "findById", async () => ({ activeRole: "owner", role: "owner" }));
  const create = t.mock.method(Property, "create", async (property) => property);
  const res = response();
  await createProperty({
    auth: { userId: String(owner) },
    body: {
      title: "Test PG",
      propertyType: "PG",
      pgTotalRooms: "4",
      bedrooms: "4",
      rent: "6000",
      roomTypes: JSON.stringify([
        { sharingType: "single", rent: 12000 },
        { sharingType: "double", rent: 8000 },
        { sharingType: "triple", rent: 7000 },
        { sharingType: "quadruple", rent: 6000 },
      ]),
      amenities: ["Wi-Fi", "Semi-furnished"],
    },
    files: {},
  }, res);

  const property = create.mock.calls[0].arguments[0];
  assert.equal(res.statusCode, 201);
  assert.equal(property.pgInventoryMode, "dynamic");
  assert.equal(property.pgTotalRooms, 4);
  assert.equal(property.roomTypes.length, 4);
  assert.equal(property.physicalRooms.length, 4);
  assert.ok(property.physicalRooms.every((room) => room.capacity === 0 && !room.sharingType));
});

test("flat listing creation accepts Food available from a single multipart amenity field", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  t.mock.method(require("../models/User"), "findById", async () => ({ activeRole: "owner", role: "owner" }));
  const create = t.mock.method(Property, "create", async (property) => property);
  const res = response();

  await createProperty({
    auth: { userId: String(owner) },
    body: {
      title: "Test flat",
      propertyType: "Flat",
      configuration: "1BHK",
      city: "Mumbai",
      address: "Test address",
      rent: "15000",
      bedrooms: "1",
      bathrooms: "1",
      description: "Test description",
      amenities: "Food available",
    },
    files: {},
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(create.mock.calls[0].arguments[0].amenities, ["Food available"]);

  const modelValidation = await new Property({
    owner,
    title: "Test flat",
    propertyType: "Flat",
    configuration: "1BHK",
    city: "Mumbai",
    address: "Test address",
    rent: 15000,
    bedrooms: 1,
    bathrooms: 1,
    description: "Test description",
    amenities: ["Food available"],
  }).validate();
  assert.equal(modelValidation?.errors.amenities, undefined);
});

test("simultaneous single-sharing acceptances cannot allocate the same last room", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const renters = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const propertyId = new mongoose.Types.ObjectId();
  const room = {
    roomNumber: "101",
    roomTypeId: null,
    sharingType: null,
    capacity: 0,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    isAvailable: true,
    roomTypes: [{ sharingType: "single", capacity: 1, totalRooms: 0, rent: 12000, securityDeposit: 0 }],
    physicalRooms: [room],
  };
  const deals = renters.map((renter) => ({
    _id: new mongoose.Types.ObjectId(),
    property: propertyId,
    renter,
    status: "pending",
    offerAmount: 12000,
    securityDeposit: 0,
    sharingType: "single",
    roomTypeId: "single",
    inventoryMode: "physical_room",
  }));
  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));
  t.mock.method(Property, "findById", async () => property);
  t.mock.method(Property, "updateOne", async (_filter, update) => {
    if (room.manualBlocked || (room.sharingType && room.sharingType !== "single") || room.bookings.some((booking) => booking.status === "active")) {
      return { modifiedCount: 0 };
    }
    room.sharingType = "single";
    room.roomTypeId = "single";
    room.capacity = 1;
    room.bookings.push(reservationFromPipeline(update));
    return { modifiedCount: 1 };
  });
  t.mock.method(Deal, "findOne", async (filter) => deals.find((deal) => String(deal.renter) === String(filter.renter)));
  t.mock.method(Deal, "updateOne", async (filter, update) => {
    const deal = deals.find((item) => String(item._id) === String(filter._id));
    if (!deal || deal.status !== "pending") return { modifiedCount: 0 };
    Object.assign(deal, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(Notification, "create", async () => ({}));

  const responses = renters.map(() => response());
  await Promise.all(renters.map((renter, index) => acceptOffer({
    auth: { userId: String(owner), activeRole: "owner" },
    params: { propertyId: String(propertyId) },
    body: { renter: String(renter) },
  }, responses[index])));

  assert.equal(responses.filter((res) => res.body.success).length, 1);
  assert.equal(responses.filter((res) => res.statusCode === 409).length, 1);
  assert.equal(room.bookings.filter((booking) => booking.status === "active").length, 1);
  assert.equal(deals.filter((deal) => deal.status === "confirmed").length, 1);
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
  assert.equal(updateProperty.mock.calls[0].arguments[2].updatePipeline, true);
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
    roomTypeId: null,
    sharingType: null,
    capacity: 0,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    isAvailable: true,
    roomTypes: [{ sharingType: "triple", capacity: 3, totalRooms: 0, rent: 6000, securityDeposit: 0 }],
    physicalRooms: [room],
  };
  t.mock.method(require("../models/User"), "findById", () => ({
    select: async () => ({ activeRole: "owner", role: "owner" }),
  }));
  t.mock.method(Property, "findById", async () => property);
  t.mock.method(Property, "findOne", () => {
    return { lean: async () => property };
  });
  const updateProperty = t.mock.method(Property, "updateOne", async (filter, update) => {
    Object.assign(property, update.$set);
    if (update.$unset) Object.keys(update.$unset).forEach((key) => delete property[key]);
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
  assert.equal(property.physicalRooms[0].bookings[0].status, "active");
  assert.equal(property.physicalRooms[0].sharingType, "triple");

  const cancelled = response();
  await cancelOfflinePgBooking({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), bookingId: added.body.booking.bookingId },
  }, cancelled);
  assert.equal(cancelled.body.success, true);
  assert.equal(property.physicalRooms[0].bookings[0].status, "cancelled");
  assert.equal(updateProperty.mock.calls.length, 2);
  assert.equal(updateProperty.mock.calls[1].arguments[1].$set.physicalRooms[0].bookings[0].status, "cancelled");
});

test("owner can block and reopen vacant rooms and beds without changing online occupants", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const onlineBooking = { bookingId: "online-1", source: "ONLINE", status: "active", bedNumber: 1 };
  const room = {
    roomNumber: "301",
    roomTypeId: "double",
    sharingType: "double",
    capacity: 2,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [onlineBooking],
  };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    roomTypes: [{ sharingType: "double", capacity: 2, rent: 8000 }],
    physicalRooms: [room],
  };
  t.mock.method(require("../models/User"), "findById", () => ({
    select: async () => ({ activeRole: "owner", role: "owner" }),
  }));
  t.mock.method(Property, "findById", () => ({
    then(resolve, reject) { return Promise.resolve(property).then(resolve, reject); },
    lean: async () => property,
  }));
  const updateProperty = t.mock.method(Property, "updateOne", async (_filter, update) => {
    Object.assign(property, update.$set);
    if (update.$unset) Object.keys(update.$unset).forEach((key) => delete property[key]);
    return { modifiedCount: 1 };
  });

  const blockedRoom = response();
  await setPgRoomBlocked({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), roomNumber: "301" },
    body: { blocked: true },
  }, blockedRoom);
  assert.equal(blockedRoom.body.success, true);
  assert.equal(property.physicalRooms[0].manualBlocked, true);
  assert.equal(property.physicalRooms[0].bookings[0].status, "active");

  const reopenedRoom = response();
  await setPgRoomBlocked({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), roomNumber: "301" },
    body: { blocked: false },
  }, reopenedRoom);
  assert.equal(property.physicalRooms[0].manualBlocked, false);

  const blockedBed = response();
  await setPgBedBlocked({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), roomNumber: "301", bedNumber: "2" },
    body: { blocked: true },
  }, blockedBed);
  assert.deepEqual(property.physicalRooms[0].blockedBeds, [2]);

  const reopenedBed = response();
  await setPgBedBlocked({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), roomNumber: "301", bedNumber: "2" },
    body: { blocked: false },
  }, reopenedBed);
  assert.deepEqual(property.physicalRooms[0].blockedBeds, []);

  const onlineBedAttempt = response();
  await setPgBedBlocked({
    auth: { userId: String(owner) },
    params: { id: String(propertyId), roomNumber: "301", bedNumber: "1" },
    body: { blocked: true },
  }, onlineBedAttempt);
  assert.equal(onlineBedAttempt.statusCode, 409);
  assert.equal(property.physicalRooms[0].bookings[0].status, "active");
  assert.equal(updateProperty.mock.calls.length, 4);
});

test("owner can rename a room without reusing a room number or losing its bookings", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const onlineBooking = { bookingId: "online-1", source: "ONLINE", status: "active", bedNumber: 1 };
  const property = {
    _id: propertyId,
    owner,
    propertyType: "PG",
    inventoryRevision: 4,
    physicalRooms: [
      { roomNumber: "101", roomTypeId: "double", sharingType: "double", capacity: 2, bookings: [onlineBooking], blockedBeds: [] },
      { roomNumber: "102", roomTypeId: null, sharingType: null, capacity: 0, bookings: [], blockedBeds: [] },
    ],
    toObject() { return { ...this }; },
  };
  t.mock.method(require("../models/User"), "findById", () => ({
    select: async () => ({ activeRole: "owner", role: "owner" }),
  }));
  t.mock.method(Property, "findById", () => ({
    then(resolve, reject) { return Promise.resolve(property).then(resolve, reject); },
    lean: async () => property,
  }));
  const updateProperty = t.mock.method(Property, "updateOne", async (_filter, update) => {
    Object.assign(property, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(mongoose, "startSession", () => ({
    withTransaction: async (callback) => callback(),
    endSession: async () => {},
  }));
  const updateDeals = t.mock.method(Deal, "updateMany", async () => ({ modifiedCount: 1 }));

  const duplicate = response();
  await renamePgRoom({
    auth: { userId: String(owner) },
    params: { id: String(propertyId) },
    body: { roomNumber: "101", newRoomNumber: " 102 " },
  }, duplicate);
  assert.equal(duplicate.statusCode, 409);

  const renamed = response();
  await renamePgRoom({
    auth: { userId: String(owner) },
    params: { id: String(propertyId) },
    body: { roomNumber: "101", newRoomNumber: " 101-A " },
  }, renamed);
  assert.equal(renamed.body.success, true);
  assert.equal(property.physicalRooms[0].roomNumber, "101-A");
  assert.deepEqual(property.physicalRooms[0].bookings, [onlineBooking]);
  assert.equal(property.inventoryRevision, 5);
  assert.equal(updateProperty.mock.callCount(), 1);
  assert.deepEqual(updateDeals.mock.calls[0].arguments[0], {
    property: propertyId, roomNumber: "101", status: "confirmed",
  });
  assert.deepEqual(updateDeals.mock.calls[0].arguments[1], { $set: { roomNumber: "101-A" } });
});
