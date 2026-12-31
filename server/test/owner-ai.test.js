const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  buildOwnerInsights,
  answerOwnerQuestionRuleBased,
} = require("../services/ownerAi.service");
const { getOwnerInsights, askOwnerAi } = require("../controllers/ownerAi.controller");

const sampleProperties = [
  {
    _id: "p1",
    propertyId: "LR-AAA111",
    title: "Penguin Residency",
    propertyType: "PG",
    city: "Bengaluru",
    locality: "Kogilu",
    rent: 7000,
    status: "approved",
    isAvailable: true,
    views: 42,
    images: ["img1.jpg"],
    location: { coordinates: [77.6123, 13.1181] },
    ratingAverage: 4.5,
    ratingCount: 2,
    roomTypes: [
      { sharingType: "single", capacity: 1, rent: 12000 },
      { sharingType: "double", capacity: 2, rent: 7000 },
    ],
    physicalRooms: [
      {
        roomNumber: "101",
        roomTypeId: "double",
        sharingType: "double",
        capacity: 2,
        manualBlocked: false,
        blockedBeds: [],
        bookings: [{ status: "active", source: "ONLINE", bedNumber: 1 }],
      },
      {
        roomNumber: "102",
        roomTypeId: "single",
        sharingType: "single",
        capacity: 1,
        manualBlocked: false,
        blockedBeds: [],
        bookings: [],
      },
      {
        roomNumber: "103",
        roomTypeId: null,
        sharingType: null,
        capacity: 0,
        manualBlocked: false,
        blockedBeds: [],
        bookings: [],
      },
    ],
  },
  {
    _id: "p2",
    propertyId: "LR-BBB222",
    title: "Sunrise Residency",
    propertyType: "Flat",
    city: "Bengaluru",
    locality: "Yelahanka",
    rent: 15000,
    status: "approved",
    isAvailable: true,
    views: 15,
    images: [],
    ratingAverage: 0,
    ratingCount: 0,
  },
];

const insights = buildOwnerInsights({
  properties: sampleProperties,
  messageStats: [
    { propertyId: "p1", totalMessages: 10, incomingMessages: 6, uniqueSenders: ["u1", "u2"] },
    { propertyId: "p2", totalMessages: 2, incomingMessages: 1, uniqueSenders: ["u2"] }, // u2 messaged both
  ],
  dealStats: [
    { propertyId: "p1", pending: 2, accepted: 1, confirmed: 1, rejected: 0, cancelled: 0 },
  ],
});

test("buildOwnerInsights computes exact views, deduplicated reach, inventory, revenue, and suggestions", () => {
  assert.equal(insights.totals.totalViews, 57);
  assert.equal(insights.totals.uniquePeopleReached, 2); // u1 + u2 deduplicated
  assert.equal(insights.totals.totalMessages, 7);
  assert.equal(insights.totals.pendingOffers, 2);
  assert.equal(insights.totals.confirmedDeals, 1);
  assert.equal(insights.totals.emptyBeds, 2); // 1 in room 101 + 1 in room 102
  assert.equal(insights.totals.occupiedBeds, 1);
  assert.equal(insights.totals.emptyRooms, 3); // 102, 103 in p1 + p2 flat
  assert.equal(insights.totals.unassignedRooms, 1); // room 103
  assert.equal(insights.totals.estimatedMonthlyRevenue, 7000); // 1 double bed occupied
  assert.equal(insights.totals.averageRating, 4.5);
  assert.ok(insights.suggestions.some((s) => s.title.includes("pending")));
  assert.ok(insights.suggestions.some((s) => s.title.includes("Add photos")));
});

test("answerOwnerQuestionRuleBased answers inventory, views, messages, offers, revenue, sharing, and ratings accurately", () => {
  const beds = answerOwnerQuestionRuleBased("How many beds are empty?", insights);
  assert.match(beds.answer, /2 empty beds/i);
  assert.match(beds.answer, /1 unassigned empty room/i);

  const rooms = answerOwnerQuestionRuleBased("How many rooms are empty in Penguin Residency?", insights);
  assert.equal(rooms.matchedProperty.title, "Penguin Residency");
  assert.match(rooms.answer, /2 completely empty rooms/i);
  assert.ok(rooms.highlights.some((h) => h.includes("102") && h.includes("103")));

  const views = answerOwnerQuestionRuleBased("Which property has the most views?", insights);
  assert.match(views.answer, /Penguin Residency/);
  assert.match(views.answer, /42/);

  const msgs = answerOwnerQuestionRuleBased("How many people messaged me?", insights);
  assert.match(msgs.answer, /7 incoming messages/);
  assert.match(msgs.answer, /2 unique renters/);

  const offers = answerOwnerQuestionRuleBased("Show my pending offers", insights);
  assert.match(offers.answer, /2 pending offers/);

  const rev = answerOwnerQuestionRuleBased("What is my estimated monthly revenue?", insights);
  assert.match(rev.answer, /7,000/);

  const rating = answerOwnerQuestionRuleBased("What is my rating?", insights);
  assert.match(rating.answer, /4\.5\/5/);

  const sharing = answerOwnerQuestionRuleBased("Which sharing type has the most empty beds?", insights);
  assert.match(sharing.answer, /Double sharing/);
  assert.match(sharing.answer, /Single sharing/);
});

test("owner AI endpoints block non-owners and validate empty questions", async () => {
  const makeRes = () => ({
    code: 200,
    body: null,
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
  });

  const resRole = makeRes();
  await getOwnerInsights({ auth: { userId: "u1", activeRole: "tenant" } }, resRole);
  assert.equal(resRole.code, 403);

  const resEmpty = makeRes();
  await askOwnerAi({ auth: { userId: "u1", activeRole: "owner" }, body: { question: "   " } }, resEmpty);
  assert.equal(resEmpty.code, 400);
});
