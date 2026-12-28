const test = require("node:test");
const assert = require("node:assert/strict");
const {
  haversineKm,
  travelMinutesEstimate,
  scoreProperty,
  deriveAutoWeights,
  parseNaturalQueryRuleBased,
} = require("../services/locationIntelligence.service");
const {
  GoogleMapsError,
  isGoogleMapsConfigured,
  placeAutocomplete,
  buildMapsLinks,
} = require("../services/googlePlaces.service");
const { sanitizePublicLocation } = require("../controllers/property.controller");

test("location intelligence calculates straight-line distance and estimates travel", () => {
  const distance = haversineKm([77.5946, 12.9716], [77.6, 12.98]);
  assert.ok(distance > 0 && distance < 2);
  assert.equal(travelMinutesEstimate(5, "bike"), 20);
  assert.equal(travelMinutesEstimate(5, "walking"), 60);
});

test("location score rewards budget and essential destination fit", () => {
  const property = {
    title: "Test PG",
    propertyType: "PG",
    rent: 7500,
    roomTypes: [{ sharingType: "double", rent: 7500 }],
    location: { coordinates: [77.5946, 12.9716] },
    isAvailable: true,
    amenities: ["Wi-Fi"],
  };
  const result = scoreProperty(property, {
    budget: 8000,
    destinations: [{
      placeName: "Office",
      location: { coordinates: [77.595, 12.972] },
      frequency: "daily",
      travelMode: "bike",
      maxTravelTimeMinutes: 30,
      importance: "essential",
    }],
  });
  assert.ok(result.score >= 70);
  assert.equal(result.available, true);
  assert.ok(result.reasons.some((reason) => reason.includes("budget")));
});

test("location score rejects properties outside an essential travel limit", () => {
  const property = {
    propertyType: "PG",
    rent: 7000,
    roomTypes: [{ sharingType: "double", rent: 7000 }],
    location: { coordinates: [77.5946, 12.9716] },
  };
  const result = scoreProperty(property, {
    budget: 8000,
    destinations: [{
      placeName: "Office",
      location: { coordinates: [78.5946, 13.9716] },
      frequency: "daily",
      travelMode: "bike",
      maxTravelTimeMinutes: 10,
      importance: "essential",
    }],
  });
  assert.equal(result.score, 0);
});

test("rule-based NLP parser extracts budget, place, facilities, sharing, amenities, and travel time", () => {
  const parsed = parseNaturalQueryRuleBased(
    "Find a PG under ₹8000 near Chanakya University with a pharmacy, grocery store and temple nearby."
  );
  assert.equal(parsed.maxRent, 8000);
  assert.equal(parsed.propertyType, "PG");
  assert.equal(parsed.destinationText, "Chanakya University");
  assert.ok(parsed.nearbyFacilities.includes("pharmacy"));
  assert.ok(parsed.nearbyFacilities.includes("grocery"));
  assert.ok(parsed.nearbyFacilities.includes("temple"));

  const parsed2 = parseNaturalQueryRuleBased(
    "Double sharing PG under 9k near Manyata Tech Park within 20 mins by bike with Wi-Fi and food"
  );
  assert.equal(parsed2.maxRent, 9000);
  assert.equal(parsed2.destinationText, "Manyata Tech Park");
  assert.deepEqual(parsed2.sharingTypes, ["double"]);
  assert.equal(parsed2.maxTravelTimeMinutes, 20);
  assert.equal(parsed2.travelMode, "bike");
  assert.ok(parsed2.amenities.includes("Wi-Fi"));
  assert.ok(parsed2.amenities.includes("Food available"));

  const savedRef = parseNaturalQueryRuleBased("PG under ₹9000 near my college with grocery");
  assert.equal(savedRef.destinationText, null);
  assert.ok(savedRef.destinationTypes.includes("college"));
});

test("deriveAutoWeights increases priority for specified requirements", () => {
  const base = deriveAutoWeights({});
  const focused = deriveAutoWeights({
    budget: 8000,
    nearbyFacilities: ["grocery", "pharmacy", "temple"],
    destinations: [{ importance: "essential" }],
  });
  assert.ok(focused.commute > base.commute);
  assert.ok(focused.nearbyFacilities > base.nearbyFacilities);
});

test("scoreProperty uses Google Routes times and real nearby facilities when provided", () => {
  const property = {
    title: "Routes PG",
    propertyType: "PG",
    rent: 7000,
    isAvailable: true,
    location: { coordinates: [77.6123, 13.1181] },
    amenities: ["Wi-Fi", "Food available"],
  };
  const result = scoreProperty(
    property,
    {
      budget: 8000,
      requiredAmenities: ["Wi-Fi"],
      destinations: [{
        placeName: "Chanakya University",
        location: { coordinates: [77.7551, 13.2219] },
        frequency: "daily",
        travelMode: "bike",
        maxTravelTimeMinutes: 60,
        importance: "preferred",
      }],
    },
    {
      routesByDestIndex: { 0: { distanceKm: 25.1, durationMinutes: 43, source: "google_routes" } },
      nearbyFacilities: [
        { category: "grocery", placeName: "Fresh Mart", straightLineDistanceKm: 0.4 },
        { category: "pharmacy", placeName: "MedPlus", straightLineDistanceKm: 0.6 },
        { category: "temple", placeName: "Shiva Temple", straightLineDistanceKm: 0.8 },
      ],
      requestedNearbyCategories: ["grocery", "pharmacy", "temple"],
    }
  );
  assert.equal(result.confidence, "high");
  assert.equal(result.commuteDetails[0].source, "google_routes");
  assert.equal(result.commuteDetails[0].durationMinutes, 43);
  assert.ok(result.reasons.some((r) => r.includes("Google Routes")));
  assert.ok(result.reasons.some((r) => r.includes("Nearby found")));
});

test("googlePlaces.service reports MISSING_KEY clearly when GOOGLE_MAPS_SERVER_API_KEY is absent", async () => {
  const original = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  try {
    delete process.env.GOOGLE_MAPS_SERVER_API_KEY;
    assert.equal(isGoogleMapsConfigured(), false);
    await assert.rejects(
      () => placeAutocomplete("Bengaluru"),
      (err) => err instanceof GoogleMapsError && err.code === "MISSING_KEY" && err.status === 503
    );
  } finally {
    if (original !== undefined) process.env.GOOGLE_MAPS_SERVER_API_KEY = original;
  }
});

test("buildMapsLinks produces valid Google Maps and Directions URLs", () => {
  const links = buildMapsLinks([77.6123, 13.1181], "ChIJ123", [77.7551, 13.2219], "bike");
  assert.match(links.openInMapsLink, /^https:\/\/www\.google\.com\/maps\/search\//);
  assert.match(links.openInMapsLink, /query_place_id=ChIJ123/);
  assert.match(links.directionsLink, /^https:\/\/www\.google\.com\/maps\/dir\//);
  assert.match(links.directionsLink, /travelmode=two_wheeler/);
});

test("sanitizePublicLocation masks hidden and approximate owner coordinates", () => {
  const hiddenProp = {
    locality: "Kogilu",
    city: "Bengaluru",
    address: "123 Secret Lane",
    formattedAddress: "123 Secret Lane, Bengaluru",
    googlePlaceId: "ChIJsecret",
    locationSharing: "hidden",
    location: { type: "Point", coordinates: [77.612345, 13.118123] },
  };
  sanitizePublicLocation(hiddenProp);
  assert.equal(hiddenProp.location, undefined);
  assert.equal(hiddenProp.formattedAddress, undefined);
  assert.equal(hiddenProp.googlePlaceId, undefined);
  assert.equal(hiddenProp.address, "Kogilu, Bengaluru");

  const approxProp = {
    locality: "Kogilu",
    city: "Bengaluru",
    address: "456 Private Apt",
    formattedAddress: "456 Private Apt, Bengaluru",
    googlePlaceId: "ChIJapprox",
    locationSharing: "approximate",
    location: { type: "Point", coordinates: [77.612345, 13.118123] },
  };
  sanitizePublicLocation(approxProp);
  assert.deepEqual(approxProp.location.coordinates, [77.61, 13.12]);
  assert.equal(approxProp.formattedAddress, undefined);
  assert.equal(approxProp.googlePlaceId, undefined);
  assert.equal(approxProp.address, "Kogilu, Bengaluru");
});
