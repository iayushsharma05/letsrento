const { test } = require("node:test");
const assert = require("node:assert/strict");
const Property = require("../models/Property");
const { listProperties } = require("../controllers/property.controller");

function listing(title, coordinates) {
  const data = {
    title,
    propertyType: "PG",
    location: { coordinates },
    pinCode: "123456",
    roomTypes: [{ sharingType: "double", capacity: 2, totalRooms: 1, rent: 7000, securityDeposit: 0 }],
    physicalRooms: [{ roomTypeId: "double", sharingType: "double", capacity: 2, bookings: [] }],
  };
  return { ...data, toObject: () => ({ ...data }) };
}

function mockListings(t) {
  const data = [
    listing("Distant", [78, 26]),
    listing("Second", [77, 24.1]),
    listing("No coordinates"),
    listing("First", [77, 24.01]),
  ];
  return t.mock.method(Property, "find", () => ({
    populate() { return this; },
    sort: async () => data,
  }));
}

async function browse(query) {
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
  await listProperties({ query }, res);
  assert.equal(res.body.success, true);
  return res.body;
}

test("nearby browsing sorts before pagination and skips distant or unlocated properties", async (t) => {
  mockListings(t);
  const query = { lat: "24", lng: "77", radiusKm: "25", limit: "1" };
  const first = await browse(query);
  assert.equal(first.properties[0].title, "First");
  assert.equal(first.properties[0].distanceKm.toFixed(1), "1.1");
  assert.equal(first.hasMore, true);
  const second = await browse({ ...query, page: "2" });
  assert.equal(second.properties[0].title, "Second");
  assert.equal(second.hasMore, false);
  assert.equal(second.properties[0].pinCode, undefined);
});

test("search without coordinates includes distant listings and applies the selected controls", async (t) => {
  const find = mockListings(t);
  const result = await browse({ search: "Distant", propertyType: "PG", configuration: "1RK", minRent: "5000", maxRent: "9000" });
  const filter = find.mock.calls[0].arguments[0];
  assert.equal(filter.propertyType, "PG");
  assert.equal(filter.configuration, "1RK");
  assert.equal(filter.rent, undefined);
  assert.ok(filter.$or[0].title.test("Distant"));
  assert.equal(result.properties[0].title, "Distant");
  assert.equal(result.properties[0].distanceKm, undefined);
});

test("profile city fallback matches a literal city name", async (t) => {
  const find = mockListings(t);
  await browse({ city: "A.B" });
  const { city } = find.mock.calls[0].arguments[0];
  assert.ok(city.test("a.b"));
  assert.ok(!city.test("AxB"));
});
