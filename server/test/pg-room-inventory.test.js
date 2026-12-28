const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  parseRoomTypes,
  syncPhysicalRooms,
  roomTypeSummary,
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
