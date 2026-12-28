const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Property = require("../models/Property");
const {
  parseRoomTypes,
  parseDynamicRoomTypes,
  createUnassignedPhysicalRooms,
  syncDynamicPhysicalRooms,
  syncPhysicalRooms,
  roomTypeSummary,
  physicalInventorySummary,
  availableBedSlots,
  bookingCondition,
  reserveBedUpdate,
} = require("../utils/pgRoomInventory");

const roomTypes = [
  { sharingType: "single", totalRooms: 1, rent: 12000 },
  { sharingType: "double", totalRooms: 2, rent: 8000, securityDeposit: 10000 },
  { sharingType: "triple", totalRooms: 0, rent: 0 },
  { sharingType: "quadruple", totalRooms: 1, rent: 5000 },
];

test("PG room type configuration fixes capacity and generates unique physical rooms", () => {
  const parsed = parseRoomTypes(roomTypes);
  assert.deepEqual(parsed.map(({ sharingType, capacity, totalRooms }) => ({ sharingType, capacity, totalRooms })), [
    { sharingType: "single", capacity: 1, totalRooms: 1 },
    { sharingType: "double", capacity: 2, totalRooms: 2 },
    { sharingType: "quadruple", capacity: 4, totalRooms: 1 },
  ]);
  const rooms = syncPhysicalRooms(parsed);
  assert.equal(rooms.length, 4);
  assert.equal(new Set(rooms.map((room) => room.roomNumber)).size, 4);
  assert.deepEqual(rooms.map((room) => room.capacity), [1, 2, 2, 4]);
});

test("dynamic PG inventory starts unassigned and assigns the next room to sharing only on booking", () => {
  const rates = parseDynamicRoomTypes([
    { sharingType: "single", rent: 12000 },
    { sharingType: "double", rent: 8000 },
    { sharingType: "triple", rent: 7000 },
    { sharingType: "quadruple", rent: 6000 },
  ]);
  const rooms = createUnassignedPhysicalRooms(3);
  assert.equal(rooms.length, 3);
  assert.ok(rooms.every((room) => !room.sharingType && room.capacity === 0));
  assert.deepEqual(availableBedSlots({ physicalRooms: rooms }, "double"), [
    { roomNumber: "101", bedNumber: 1, assignSharing: true },
    { roomNumber: "101", bedNumber: 2, assignSharing: true },
    { roomNumber: "102", bedNumber: 1, assignSharing: true },
    { roomNumber: "102", bedNumber: 2, assignSharing: true },
    { roomNumber: "103", bedNumber: 1, assignSharing: true },
    { roomNumber: "103", bedNumber: 2, assignSharing: true },
  ]);
  const assigned = {
    ...rooms[0],
    sharingType: "double",
    roomTypeId: "double",
    capacity: 2,
    bookings: [{ bookingId: "double-1", status: "active", source: "ONLINE", bedNumber: 1 }],
  };
  const afterFirstBooking = [assigned, ...rooms.slice(1)];
  assert.equal(availableBedSlots({ physicalRooms: afterFirstBooking }, "double")[0].bedNumber, 2);
  assert.equal(availableBedSlots({ physicalRooms: afterFirstBooking }, "triple")[0].roomNumber, "102");
  assert.equal(roomTypeSummary(rates, afterFirstBooking).find((type) => type.sharingType === "triple").unassignedRooms, 2);
  assert.throws(() => parseDynamicRoomTypes([{ sharingType: "single", rent: 1 }]), /monthly rent for Single/);
});

test("dynamic reservations offer valid beds for all four sharing capacities", () => {
  const capacityByType = { single: 1, double: 2, triple: 3, quadruple: 4 };
  for (const [sharingType, capacity] of Object.entries(capacityByType)) {
    const [room] = createUnassignedPhysicalRooms(1);
    const slots = availableBedSlots({ physicalRooms: [room] }, sharingType);
    assert.deepEqual(slots.map((slot) => slot.bedNumber), Array.from({ length: capacity }, (_, index) => index + 1));
    const condition = bookingCondition(room.roomNumber, `${sharingType}-booking`, sharingType, 1);
    const reservation = reserveBedUpdate(room.roomNumber, {
      bookingId: `${sharingType}-booking`,
      sharingType,
      bedNumber: 1,
      source: "ONLINE",
    });
    assert.ok(JSON.stringify(condition).includes(sharingType));
    const roomUpdate = reservation[0].$set.physicalRooms.$map.in.$cond[1].$mergeObjects[1];
    assert.equal(roomUpdate.sharingType.$cond[1], sharingType);
    assert.equal(roomUpdate.capacity.$cond[1], capacity);
  }
});

test("PG physical inventory summary counts vacant rooms and remaining beds", () => {
  const summary = physicalInventorySummary([
    { capacity: 0, bookings: [], blockedBeds: [] },
    {
      capacity: 2,
      sharingType: "double",
      bookings: [{ status: "active", bedNumber: 1 }],
      blockedBeds: [],
    },
    {
      capacity: 1,
      sharingType: "single",
      bookings: [{ status: "active", bedNumber: 1 }],
      blockedBeds: [],
    },
  ]);
  assert.deepEqual(summary, {
    totalRooms: 3,
    vacantRooms: 1,
    partiallyOccupiedRooms: 1,
    fullRooms: 1,
    availableRooms: 2,
    availableBeds: 1,
    unassignedRooms: 1,
  });
});

test("dynamic PG model accepts the total-room inventory with all rent options", async () => {
  const property = new Property({
    owner: new mongoose.Types.ObjectId(),
    title: "Test PG",
    city: "Pune",
    address: "Test address",
    rent: 6000,
    bedrooms: 2,
    bathrooms: 1,
    description: "Test description",
    propertyType: "PG",
    pgInventoryMode: "dynamic",
    pgTotalRooms: 2,
    roomTypes: parseDynamicRoomTypes([
      { sharingType: "single", rent: 12000 },
      { sharingType: "double", rent: 8000 },
      { sharingType: "triple", rent: 7000 },
      { sharingType: "quadruple", rent: 6000 },
    ]),
    physicalRooms: createUnassignedPhysicalRooms(2),
  });
  await assert.doesNotReject(property.validate());
});

test("dynamic inventory keeps occupied rooms, releases vacant rooms and blocks manual beds from allocation", () => {
  const rooms = createUnassignedPhysicalRooms(3);
  const occupied = {
    ...rooms[0],
    sharingType: "triple",
    roomTypeId: "triple",
    capacity: 3,
    bookings: [{ bookingId: "triple-1", status: "active", source: "OFFLINE", bedNumber: 1 }],
  };
  const blocked = {
    ...rooms[1],
    sharingType: "double",
    roomTypeId: "double",
    capacity: 2,
    blockedBeds: [2],
  };
  const synced = syncDynamicPhysicalRooms(3, [occupied, blocked, rooms[2]]);
  assert.equal(synced[0].sharingType, "triple");
  assert.equal(synced[1].sharingType, "double");
  assert.equal(synced[2].sharingType, null);
  assert.deepEqual(availableBedSlots({ physicalRooms: synced }, "double").map((slot) => slot.bedNumber), [1, 1, 2]);
  assert.throws(() => syncDynamicPhysicalRooms(1, [occupied, blocked, rooms[2]]), /booking history or manual blocks/);
});

test("PG room edits preserve booking history and refuse to remove rooms that contain it", () => {
  const [room] = syncPhysicalRooms(parseRoomTypes([{ sharingType: "double", totalRooms: 1, rent: 8000 }]));
  room.bookings.push({
    bookingId: "offline-1",
    source: "OFFLINE",
    status: "cancelled",
    bedNumber: 1,
  });
  const updated = syncPhysicalRooms(
    parseRoomTypes([{ sharingType: "double", totalRooms: 1, rent: 8500 }]),
    [room]
  );
  assert.equal(updated[0].bookings.length, 1);
  assert.throws(() => syncPhysicalRooms(parseRoomTypes([
    { sharingType: "double", totalRooms: 0, rent: 0 },
    { sharingType: "single", totalRooms: 1, rent: 12000 },
  ]), [room]), /booking history/);
  assert.throws(() => syncPhysicalRooms(parseRoomTypes([{ sharingType: "single", totalRooms: 1, rent: 1 }]), [room]), /cannot be removed/);
});

test("PG summaries derive beds and room states from online and offline active bookings", () => {
  const types = parseRoomTypes([
    { sharingType: "double", totalRooms: 2, rent: 8000 },
    { sharingType: "single", totalRooms: 1, rent: 12000 },
  ]);
  const rooms = [
    { roomNumber: "101", roomTypeId: "double", sharingType: "double", capacity: 2, bookings: [{ status: "active", source: "ONLINE", bedNumber: 1 }] },
    { roomNumber: "102", roomTypeId: "double", sharingType: "double", capacity: 2, bookings: [] },
    { roomNumber: "103", roomTypeId: "single", sharingType: "single", capacity: 1, bookings: [{ status: "active", source: "OFFLINE", bedNumber: 1 }] },
  ];
  const summary = roomTypeSummary(types, rooms);
  assert.deepEqual(
    (({ availableBeds, onlineBookedBeds, offlineBookedBeds, fullyOccupiedRooms, partiallyOccupiedRooms, emptyRooms, totalBeds }) =>
      ({ availableBeds, onlineBookedBeds, offlineBookedBeds, fullyOccupiedRooms, partiallyOccupiedRooms, emptyRooms, totalBeds }))(summary[0]),
    { availableBeds: 3, onlineBookedBeds: 1, offlineBookedBeds: 0, fullyOccupiedRooms: 0, partiallyOccupiedRooms: 1, emptyRooms: 1, totalBeds: 4 }
  );
  assert.deepEqual(availableBedSlots({ physicalRooms: rooms }, "double"), [
    { roomNumber: "101", bedNumber: 2 },
    { roomNumber: "102", bedNumber: 1 },
    { roomNumber: "102", bedNumber: 2 },
  ]);
});

test("bed reservations include conditional room, bed, and idempotency checks", () => {
  const condition = bookingCondition("101", "booking-id", "double", 2);
  const reservation = reserveBedUpdate("101", {
    bookingId: "booking-id",
    bedNumber: 2,
    source: "OFFLINE",
  });
  const serialized = JSON.stringify(reservation);
  assert.ok(condition.$expr);
  assert.ok(JSON.stringify(condition).includes("booking-id"));
  assert.ok(JSON.stringify(condition).includes("double"));
  assert.ok(JSON.stringify(condition).includes('"$eq":["$$booking.bedNumber",2]'));
  assert.ok(serialized.includes('"bedNumber":2'));
  assert.ok(serialized.includes('"source":"OFFLINE"'));
});

test("PG room type parsing rejects invalid counts, rent, and sharing types", () => {
  assert.throws(() => parseRoomTypes([{ sharingType: "double", totalRooms: -1, rent: 8000 }]), /whole number/);
  assert.throws(() => parseRoomTypes([{ sharingType: "double", totalRooms: 1, rent: 0 }]), /monthly rent/);
  assert.throws(() => parseRoomTypes([{ sharingType: "five", totalRooms: 1, rent: 1 }]), /only once/);
  assert.throws(() => parseRoomTypes([{ sharingType: "double", totalRooms: 0, rent: 0 }]), /at least one/);
});
