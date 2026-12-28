const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
  roomsRequired,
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
    { capacity: 3, totalRooms: 2, availableRooms: 2 },
    { capacity: 4, totalRooms: 5, availableRooms: 5 },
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
    { capacity: 3, totalRooms: 5, availableRooms: 3 },
  ]);
  assert.throws(() => updateRoomCapacities([
    { capacity: 3, totalRooms: 1 },
    { capacity: 4, totalRooms: 2 },
  ], current), /cannot be lower/);
  assert.throws(() => updateRoomCapacities([
    { capacity: 4, totalRooms: 2 },
  ], current), /cannot be removed/);
});

test("PG group size determines how many capacity-matched rooms are required", () => {
  assert.equal(roomsRequired("single", 3), 1);
  assert.equal(roomsRequired("triple", 3), 1);
  assert.equal(roomsRequired("quadruple", 3), 2);
  assert.equal(roomsRequired("quadruple", 4), 1);
  assert.equal(roomsRequired("quadruple", 2), 0);
});

test("PG inventory rejects invalid room counts and incomplete sharing rates", () => {
  assert.throws(() => readRoomCapacities([{ capacity: 2, totalRooms: 1 }]), /capacity \(3 or 4 people\)/);
  assert.throws(() => readRoomCapacities([{ capacity: 3, totalRooms: 0 }]), /at least one/);
  assert.throws(() => readSharingRates(sharingRates.slice(0, 3)), /single, double, three, and four/);
  assert.throws(() => readSharingRates([...sharingRates, sharingRates[0]]), /only once/);
});
