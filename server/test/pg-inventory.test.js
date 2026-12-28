const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
  canJoinSharingRoom,
  sharingReservationAvailabilityFilter,
  sharingReservationUpdate,
} = require("../utils/pgInventory");

const sharingRates = [
  { sharing: "single", rent: 18000 },
  { sharing: "double", rent: 12000 },
  { sharing: "triple", rent: 9000 },
  { sharing: "quadruple", rent: 7000 },
];

test("PG inventory stores physical 3- and 4-person room counts separately from sharing prices", () => {
  const roomCapacities = readRoomCapacities(JSON.stringify([
    { capacity: 3, totalRooms: "2" },
    { capacity: 4, totalRooms: "5" },
  ]));

  assert.deepEqual(roomCapacities, [
    { capacity: 3, totalRooms: 2, availableRooms: 2, emptyRooms: 2, partialOccupancies: [] },
    { capacity: 4, totalRooms: 5, availableRooms: 5, emptyRooms: 5, partialOccupancies: [] },
  ]);
  assert.deepEqual(readSharingRates(sharingRates), sharingRates);
});

test("PG room edits preserve confirmed inventory and reject reductions below booked rooms", () => {
  const current = [
    { capacity: 3, totalRooms: 4, availableRooms: 2 },
    { capacity: 4, totalRooms: 2, availableRooms: 2 },
  ];

  assert.deepEqual(updateRoomCapacities([
    { capacity: 3, totalRooms: 5 },
    { capacity: 4, totalRooms: 0 },
  ], current), [
    { capacity: 3, totalRooms: 5, availableRooms: 3, emptyRooms: 3, partialOccupancies: [] },
  ]);
  assert.throws(() => updateRoomCapacities([
    { capacity: 3, totalRooms: 1 },
    { capacity: 4, totalRooms: 2 },
  ], current), /cannot be lower/);
  assert.throws(() => updateRoomCapacities([
    { capacity: 4, totalRooms: 2 },
  ], current), /cannot be removed/);
});

test("PG sharing slots remain available until their selected room is full", () => {
  for (const [sharing, capacity, occupants] of [
    ["double", 3, 2],
    ["triple", 3, 3],
    ["quadruple", 4, 4],
  ]) {
    const partialRoom = {
      capacity,
      availableRooms: 1,
      emptyRooms: 0,
      partialOccupancies: [{ sharing, occupants: occupants - 1 }],
    };
    assert.equal(canJoinSharingRoom(partialRoom, sharing), true);
    assert.equal(canJoinSharingRoom({ ...partialRoom, availableRooms: 0, partialOccupancies: [] }, sharing), false);
    const filter = sharingReservationAvailabilityFilter(capacity, sharing);
    const update = sharingReservationUpdate(capacity, sharing);
    const serialized = JSON.stringify(update);
    assert.ok(filter.$expr);
    assert.ok(serialized.includes(`"$$nextOccupants",${occupants}`));
    assert.ok(serialized.includes('"$subtract":["$$room.availableRooms",1]'));
  }
});

test("single sharing consumes an available room immediately", () => {
  const room = { capacity: 3, availableRooms: 1, emptyRooms: 1, partialOccupancies: [] };
  assert.equal(canJoinSharingRoom(room, "single"), true);
  assert.equal(canJoinSharingRoom({ ...room, availableRooms: 0, emptyRooms: 0 }, "single"), false);
  assert.ok(JSON.stringify(sharingReservationUpdate(3, "single")).includes('"$$nextOccupants",1'));
});

test("PG inventory rejects invalid room counts and incomplete sharing rates", () => {
  assert.throws(() => readRoomCapacities([{ capacity: 2, totalRooms: 1 }]), /capacity \(3 or 4 people\)/);
  assert.throws(() => readRoomCapacities([{ capacity: 3, totalRooms: 0 }]), /at least one/);
  assert.throws(() => readSharingRates(sharingRates.slice(0, 3)), /single, double, three, and four/);
  assert.throws(() => readSharingRates([...sharingRates, sharingRates[0]]), /only once/);
});
