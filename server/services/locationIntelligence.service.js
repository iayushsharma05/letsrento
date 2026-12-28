const EARTH_RADIUS_KM = 6371;
const AI_TIMEOUT_MS = 8000;

const ALLOWED_AMENITIES = [
  "Wi-Fi",
  "Lift",
  "Parking",
  "Power backup",
  "24/7 security",
  "Furnished",
  "Semi-furnished",
  "Air conditioning",
  "Gym",
  "Swimming pool",
  "Pet friendly",
  "Washing machine",
  "Geyser",
  "Food available",
];

const ALLOWED_SHARING = ["single", "double", "triple", "quadruple"];
const ALLOWED_NEARBY = ["grocery", "pharmacy", "temple", "tea", "restaurant", "hospital", "bus", "metro", "railway"];
const ALLOWED_TRAVEL_MODES = ["walking", "bike", "car", "public_transport"];
const ALLOWED_FREQUENCIES = ["daily", "every_2_3_days", "weekly", "occasionally"];
const ALLOWED_DESTINATION_TYPES = [
  "office", "college", "friend_pg", "gym", "hospital", "temple",
  "grocery", "railway", "metro", "bus", "restaurant", "tea", "pharmacy", "custom",
];

const CATEGORY_DISPLAY = {
  grocery: "grocery store",
  pharmacy: "pharmacy",
  temple: "temple",
  tea: "tea stall",
  restaurant: "restaurant",
  hospital: "hospital",
  bus: "bus stop",
  metro: "metro station",
  railway: "railway station",
};

const radians = (value) => (value * Math.PI) / 180;

const haversineKm = (from, to) => {
  if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) return null;
  const [lng1, lat1] = from.map(Number);
  const [lng2, lat2] = to.map(Number);
  if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) return null;
  const latDelta = radians(lat2 - lat1);
  const lngDelta = radians(lng2 - lng1);
  const a = Math.sin(latDelta / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(lngDelta / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
};

const travelMinutesEstimate = (distanceKm, mode) => {
  if (!Number.isFinite(distanceKm)) return null;
  const speeds = {
    walking: 5,
    bike: 15,
    car: 25,
    public_transport: 18,
  };
  return Math.round((distanceKm / (speeds[mode] || speeds.bike)) * 60);
};

const frequencyWeight = (frequency) => ({
  daily: 1,
  every_2_3_days: 0.75,
  weekly: 0.5,
  occasionally: 0.25,
})[frequency] || 0.25;

const importanceWeight = (importance) => ({
  essential: 1,
  preferred: 0.7,
  optional: 0.35,
})[importance] || 0.35;

const rentForProperty = (property, preferences = {}) => {
  if (property.propertyType === "PG") {
    const desiredSharingTypes = preferences.desiredSharingTypes || [];
    const roomTypes = (property.roomTypes || []).filter((item) => !desiredSharingTypes.length || desiredSharingTypes.includes(item.sharingType));
    const rates = (property.sharingRates || []).filter((item) => !desiredSharingTypes.length || desiredSharingTypes.includes(item.sharing));
    const options = (property.roomOptions || []).filter((item) => !desiredSharingTypes.length || desiredSharingTypes.includes(item.sharing));
    const rentValues = [
      ...roomTypes.map((item) => Number(item.rent)),
      ...rates.map((item) => Number(item.rent)),
      ...options.map((item) => Number(item.rent)),
    ].filter((value) => Number.isFinite(value) && value > 0);
    if (rentValues.length) return Math.min(...rentValues);
  }
  const baseRent = Number(property.rent);
  return Number.isFinite(baseRent) && baseRent >= 0 ? baseRent : NaN;
};

const availableForProperty = (property, preferences = {}) => {
  if (property.isAvailable === false) return false;
  if (property.propertyType !== "PG") return true;
  const desiredSharingTypes = preferences.desiredSharingTypes || [];
  const matchesSharing = (sharing) => !desiredSharingTypes.length || !sharing || desiredSharingTypes.includes(sharing);
  if (property.physicalRooms?.length) {
    return property.physicalRooms.some((room) =>
      matchesSharing(room.sharingType)
      && !room.manualBlocked
      && (
        (!room.sharingType && !room.bookings?.some((booking) => booking.status === "active"))
        || (room.bookings?.filter((booking) => booking.status === "active").length || 0) < (room.capacity || 0)
      )
    );
  }
  if (property.roomTypes?.length) {
    return property.roomTypes.some((room) => {
      if (!matchesSharing(room.sharingType)) return false;
      if (room.availableBeds != null) return Number(room.availableBeds) > 0;
      return true;
    });
  }
  if (property.sharingRates?.length) {
    return property.sharingRates.some((room) => matchesSharing(room.sharing));
  }
  if (property.roomCapacities?.length) {
    return property.roomCapacities.some((room) => Number(room.availableRooms) > 0);
  }
  if (property.roomOptions?.length) {
    return property.roomOptions.some((room) => matchesSharing(room.sharing) && Number(room.availableRooms) > 0);
  }
  return property.isAvailable !== false;
};

const deriveAutoWeights = (preferences = {}) => {
  const destinations = Array.isArray(preferences.destinations) ? preferences.destinations : [];
  const requestedFacilities = Array.isArray(preferences.nearbyFacilities) ? preferences.nearbyFacilities : [];
  const hasBudget = Number.isFinite(Number(preferences.budget)) && Number(preferences.budget) > 0;
  const amenityCount = new Set([
    ...(preferences.requiredAmenities || []),
    ...(preferences.preferredAmenities || []),
  ]).size;
  const hasEssentialDest = destinations.some((d) => d.importance === "essential");

  const raw = {
    commute: destinations.length ? (hasEssentialDest ? 40 : 34) : 10,
    nearbyFacilities: requestedFacilities.length ? Math.min(35, 18 + requestedFacilities.length * 4) : 15,
    rent: hasBudget ? 30 : 18,
    availability: 10,
    amenities: amenityCount ? Math.min(25, 12 + amenityCount * 3) : 10,
  };
  const total = Object.values(raw).reduce((sum, val) => sum + val, 0) || 1;
  return {
    commute: Math.round((raw.commute / total) * 100),
    nearbyFacilities: Math.round((raw.nearbyFacilities / total) * 100),
    rent: Math.round((raw.rent / total) * 100),
    availability: Math.round((raw.availability / total) * 100),
    amenities: Math.round((raw.amenities / total) * 100),
  };
};

const scoreProperty = (property, preferences = {}, context = {}) => {
  const normalizedWeights = deriveAutoWeights({
    ...preferences,
    nearbyFacilities: context.requestedNearbyCategories || preferences?.nearbyFacilities || [],
  });
  const weightTotal = Object.values(normalizedWeights).reduce((sum, value) => sum + value, 0) || 1;
  const propertyLocation = property.location?.coordinates;
  const reasons = [];
  const commuteDetails = [];
  let commuteNumerator = 0;
  let commuteDenominator = 0;
  let essentialFailed = false;
  let distanceToPrimaryKm = null;
  let usedGoogleRoutes = false;

  const destinations = Array.isArray(preferences?.destinations) ? preferences.destinations : [];
  destinations.forEach((destination, index) => {
    const destCoords = destination.location?.coordinates;
    const straightKm = haversineKm(propertyLocation, destCoords);
    const route = context.routesByDestIndex?.[index] || null;

    if (!route && !Number.isFinite(straightKm)) return;

    const distanceKm = route ? route.distanceKm : Number(straightKm.toFixed(2));
    const travelMinutes = route ? route.durationMinutes : travelMinutesEstimate(straightKm, destination.travelMode);
    const isRouteExact = Boolean(route);
    if (isRouteExact) usedGoogleRoutes = true;
    if (index === 0 || distanceToPrimaryKm === null) distanceToPrimaryKm = distanceKm;

    const limit = Number(destination.maxTravelTimeMinutes);
    const prefWeight = frequencyWeight(destination.frequency) * importanceWeight(destination.importance);
    commuteDenominator += prefWeight;

    const hasLimit = Number.isFinite(limit) && limit > 0;
    const withinLimit = !hasLimit || travelMinutes <= limit;
    const fit = hasLimit
      ? (travelMinutes <= limit
        ? Math.max(65, 100 - (travelMinutes / limit) * 35)
        : Math.max(0, 65 * (limit / Math.max(travelMinutes, 1))))
      : Math.max(10, 100 - distanceKm * 3.5);

    commuteNumerator += Math.max(0, Math.min(100, fit)) * prefWeight;

    commuteDetails.push({
      placeName: destination.placeName || "Destination",
      placeId: destination.placeId || "",
      travelMode: destination.travelMode || "bike",
      distanceKm,
      durationMinutes: travelMinutes,
      source: isRouteExact ? "google_routes" : "straight_line_estimate",
      withinLimit,
    });

    if (destination.importance === "essential" && hasLimit && !withinLimit) {
      essentialFailed = true;
      reasons.push(`Essential destination ${destination.placeName} is outside your ${limit} min travel limit (${travelMinutes} min ${isRouteExact ? "by route" : "est."}).`);
    } else if (destination.placeName) {
      const modeLabel = (destination.travelMode || "bike").replaceAll("_", " ");
      reasons.push(
        isRouteExact
          ? `${destination.placeName}: ${travelMinutes} min (${distanceKm} km by ${modeLabel}, Google Routes).`
          : `${destination.placeName}: ~${distanceKm} km straight-line (~${travelMinutes} min est. by ${modeLabel}).`
      );
    }
  });

  if (essentialFailed) {
    return {
      score: 0,
      confidence: usedGoogleRoutes ? "high" : "low",
      reasons: [...reasons, "Filtered out: an essential destination exceeds your travel limit."],
      commuteMinutes: commuteDetails[0]?.durationMinutes ?? null,
      commuteDetails,
      distanceToPrimaryKm,
      monthlyTravelCost: null,
      estimatedMonthlyTotal: null,
      rent: null,
      available: false,
      nearbySummary: null,
      priorityWeights: normalizedWeights,
    };
  }

  const commuteScore = commuteDenominator ? commuteNumerator / commuteDenominator : 55;
  const rent = rentForProperty(property, preferences);
  const budget = Number(preferences?.budget);
  const rentScore = !Number.isFinite(rent) ? 50
    : !Number.isFinite(budget) || budget <= 0 ? 70
      : rent <= budget ? Math.min(100, 92 + ((budget - rent) / Math.max(budget, 1)) * 8)
        : Math.max(0, 100 - ((rent - budget) / budget) * 120);

  const available = availableForProperty(property, preferences);
  const availabilityScore = available ? 100 : 0;

  const requiredAmenities = preferences?.requiredAmenities || [];
  const preferredAmenities = preferences?.preferredAmenities || [];
  const amenities = Array.isArray(property.amenities) ? property.amenities : [];
  const roomFlags = (property.roomTypes || []).reduce((acc, room) => {
    if (room.wifi) acc.add("Wi-Fi");
    if (room.airConditioning) acc.add("Air conditioning");
    if (room.foodAvailable) acc.add("Food available");
    if (room.furnishing === "Furnished") acc.add("Furnished");
    return acc;
  }, new Set(amenities));
  const combinedAmenities = [...roomFlags];

  const uniqueAmenityTargets = [...new Set([...requiredAmenities, ...preferredAmenities])];
  const matchedAmenities = uniqueAmenityTargets.filter((item) => combinedAmenities.includes(item));
  const missingRequiredAmenities = requiredAmenities.filter((item) => !combinedAmenities.includes(item));
  const amenityScore = uniqueAmenityTargets.length
    ? (matchedAmenities.length / uniqueAmenityTargets.length) * 100
    : 70;

  // Nearby facility scoring from real Google Places results (never fabricated).
  const nearbyList = Array.isArray(context.nearbyFacilities) ? context.nearbyFacilities : null;
  const requestedCats = Array.isArray(context.requestedNearbyCategories) && context.requestedNearbyCategories.length
    ? [...new Set(context.requestedNearbyCategories)]
    : [];
  let nearbyFacilityScore = 50;
  let nearbySummary = null;

  if (nearbyList) {
    const targetCats = requestedCats.length
      ? requestedCats
      : ["grocery", "pharmacy", "temple", "tea", "restaurant", "hospital", "bus"];
    const presentCats = new Set(nearbyList.map((item) => item.category));
    const matchedCats = targetCats.filter((cat) => {
      if (cat === "transport") return presentCats.has("bus") || presentCats.has("metro") || presentCats.has("railway");
      return presentCats.has(cat);
    });
    const missingCats = targetCats.filter((cat) => !matchedCats.includes(cat));
    nearbyFacilityScore = targetCats.length ? (matchedCats.length / targetCats.length) * 100 : 50;
    nearbySummary = {
      matchedCategories: matchedCats,
      missingCategories: missingCats,
      totalFound: nearbyList.length,
    };
    if (requestedCats.length) {
      if (matchedCats.length) {
        const names = matchedCats.map((cat) => {
          const closest = nearbyList.find((item) => item.category === cat || (cat === "transport" && ["bus", "metro", "railway"].includes(item.category)));
          return closest?.straightLineDistanceKm != null
            ? `${CATEGORY_DISPLAY[cat] || cat} (${closest.straightLineDistanceKm} km)`
            : (CATEGORY_DISPLAY[cat] || cat);
        });
        reasons.push(`Nearby found: ${names.join(", ")}.`);
      }
      if (missingCats.length) {
        reasons.push(`Not found nearby: ${missingCats.map((cat) => CATEGORY_DISPLAY[cat] || cat).join(", ")}.`);
      }
    } else if (nearbyList.length > 0) {
      const catNames = [...presentCats].slice(0, 5).map((cat) => CATEGORY_DISPLAY[cat] || cat);
      reasons.push(`Nearby essentials verified via Google Places: ${catNames.join(", ")}.`);
    }
  }

  let score = Math.round(
    (commuteScore * normalizedWeights.commute
      + nearbyFacilityScore * normalizedWeights.nearbyFacilities
      + rentScore * normalizedWeights.rent
      + availabilityScore * normalizedWeights.availability
      + amenityScore * normalizedWeights.amenities) / weightTotal
  );
  if (missingRequiredAmenities.length > 0) {
    score = Math.max(0, score - missingRequiredAmenities.length * 10);
  }

  if (Number.isFinite(rent) && Number.isFinite(budget) && budget > 0) {
    reasons.unshift(rent <= budget
      ? `Starting rent ₹${rent.toLocaleString("en-IN")}/month fits your ₹${budget.toLocaleString("en-IN")} budget.`
      : `Starting rent ₹${rent.toLocaleString("en-IN")}/month is above your ₹${budget.toLocaleString("en-IN")} budget.`);
  } else if (Number.isFinite(rent)) {
    reasons.unshift(`Starting rent ₹${rent.toLocaleString("en-IN")}/month.`);
  }

  if (matchedAmenities.length > 0) {
    reasons.push(`Includes requested amenities: ${matchedAmenities.join(", ")}.`);
  }
  if (missingRequiredAmenities.length > 0) {
    reasons.push(`Missing requested amenities: ${missingRequiredAmenities.join(", ")}.`);
  }

  let monthlyTravelCost = null;
  const costPerJourney = Number(preferences?.costPerJourney);
  const workingDays = Number(preferences?.workingDaysPerMonth);
  if (Number.isFinite(costPerJourney) && costPerJourney > 0 && Number.isFinite(workingDays) && workingDays > 0) {
    const returnMultiplier = preferences?.returnJourney === false ? 1 : 2;
    monthlyTravelCost = Math.round(costPerJourney * workingDays * returnMultiplier);
  }

  const missingLocation = !Array.isArray(propertyLocation) || propertyLocation.length !== 2;
  const confidence = missingLocation ? "low" : (usedGoogleRoutes && nearbyList ? "high" : (nearbyList || usedGoogleRoutes ? "medium" : "low"));

  return {
    score: Math.max(0, Math.min(100, score)),
    confidence,
    reasons,
    rent: Number.isFinite(rent) ? rent : null,
    available,
    commuteMinutes: commuteDetails[0]?.durationMinutes ?? null,
    commuteDetails,
    distanceToPrimaryKm,
    nearbySummary,
    priorityWeights: normalizedWeights,
    monthlyTravelCost,
    estimatedMonthlyTotal: Number.isFinite(rent) && monthlyTravelCost != null ? rent + monthlyTravelCost : null,
  };
};

const parseBudgetValue = (text) => {
  const match = text.match(/(?:under|below|less\s+than|max(?:imum)?|up\s*to|upto|budget(?:\s+of)?|within)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?/i)
    || text.match(/(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?/i);
  if (!match) return null;
  let value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  if (match[2]) value *= 1000;
  return value >= 500 && value <= 500000 ? Math.round(value) : null;
};

const extractPlacePhrase = (text) => {
  const match = text.match(/\b(?:near|close\s+to|around|next\s+to|at|in)\s+(?:my\s+)?([^,.;\n]{2,90})/i);
  if (!match) return null;
  const cleaned = match[1]
    .replace(/\b(?:with|having|where|under|below|within|for|and\s+(?:a|an|good|fast|free)|max(?:imum)?|budget|by\s+(?:walk|bike|car|bus|metro|scooter))\b.*$/i, "")
    .replace(/\s+\b(?:nearby|please|pg|hostel|room|flat)\b\s*$/i, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .trim();
  if (!cleaned || cleaned.length < 3) return null;
  if (/^(college|my college|office|my office|workplace|university|me|here|friend'?s?\s*pg)$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
};

const parseNaturalQueryRuleBased = (rawText) => {
  const text = String(rawText || "").trim();
  const lower = text.toLowerCase();

  const maxRent = parseBudgetValue(text);
  const pg = /\bpg\b|paying\s+guest|hostel/i.test(text);
  const frequency = /\bevery\s+day\b|\bdaily\b/i.test(text) ? "daily"
    : /\bevery\s+2[\s-]*3\s+days\b|\btwice\s+a\s+week\b/i.test(text) ? "every_2_3_days"
      : /\bweekly\b|\bonce\s+a\s+week\b/i.test(text) ? "weekly"
        : /\boccasionally\b|\bsometimes\b/i.test(text) ? "occasionally" : "daily";

  const travelMode = /\bwalk(?:ing|able)?\b|\bon\s+foot\b/i.test(text) ? "walking"
    : /\bpublic\s+transport\b|\btransit\b|\bby\s+bus\b|\bby\s+metro\b/i.test(text) ? "public_transport"
      : /\bby\s+car\b|\bdriving\b|\bdrive\b/i.test(text) ? "car"
        : "bike";

  const minutesMatch = lower.match(/(?:within|under|less\s+than|max(?:imum)?|around)?\s*(\d{1,3})\s*(?:mins?|minutes?)\b/);
  const maxTravelTimeMinutes = minutesMatch ? Math.min(360, Math.max(1, Number(minutesMatch[1]))) : null;

  const destinationTypes = [
    [/\bmy\s+office\b|\boffice\b|\bworkplace\b|\btech\s*park\b/i, "office"],
    [/\bmy\s+college\b|\bcollege\b|\buniversity\b|\bcampus\b/i, "college"],
    [/\bfriend'?s?\s*pg\b/i, "friend_pg"],
  ].filter(([pattern]) => pattern.test(text)).map(([, type]) => type);

  const nearbyFacilities = [
    [/\bgrocer(?:y|ies)?\b|\bkirana\b|\bsupermarket\b|\bmart\b/i, "grocery"],
    [/\bpharmac(?:y|ies)\b|\bmedical\b|\bchemist\b|\bdrug\s*store\b/i, "pharmacy"],
    [/\btemple\b|\bmandir\b|\bkovil\b|\bshrine\b/i, "temple"],
    [/\btea\b|\bchai\b|\bcafe\b|\bcoffee\b/i, "tea"],
    [/\brestaurant\b|\beatery\b|\bdiner\b|\bhotel\b|\bfood\s+joint\b/i, "restaurant"],
    [/\bhospital\b|\bclinic\b|\bdoctor\b/i, "hospital"],
    [/\bbus\s+stop\b|\bbus\s+station\b|\bbmtc\b/i, "bus"],
    [/\bmetro\b|\bsubway\b/i, "metro"],
    [/\brailway\b|\btrain\s+station\b/i, "railway"],
  ].filter(([pattern]) => pattern.test(text)).map(([, type]) => type);

  const sharingTypes = [
    [/\bsingle\b|\b1\s*sharing\b|\bone\s*sharing\b|\bprivate\s+room\b/i, "single"],
    [/\bdouble\b|\b2\s*sharing\b|\btwo\s*sharing\b|\btwins?\b/i, "double"],
    [/\btriple\b|\b3\s*sharing\b|\bthree\s*sharing\b/i, "triple"],
    [/\bquad(?:ruple)?\b|\b4\s*sharing\b|\bfour\s*sharing\b/i, "quadruple"],
  ].filter(([pattern]) => pattern.test(text)).map(([, type]) => type);

  const amenities = [
    [/\bwi-?\s*fi\b|\binternet\b|\bbroadband\b/i, "Wi-Fi"],
    [/\bac\b|\bair\s*cond/i, "Air conditioning"],
    [/\bfood\b|\bmeals?\b|\btiffin\b|\bbreakfast\b|\bdinner\b/i, "Food available"],
    [/\bgym\b|\bfitness\b/i, "Gym"],
    [/\bwashing\s*machine\b|\blaundry\b/i, "Washing machine"],
    [/\bparking\b|\bbike\s+parking\b/i, "Parking"],
    [/\bsecurity\b|\bcctv\b|\b24\/7\b/i, "24/7 security"],
    [/\blift\b|\belevator\b/i, "Lift"],
    [/\bpower\s*backup\b|\bgenerator\b|\binverter\b/i, "Power backup"],
    [/\bgeyser\b|\bhot\s+water\b/i, "Geyser"],
    [/\bsemi[\s-]*furnished\b/i, "Semi-furnished"],
    [/\bfurnished\b/i, "Furnished"],
    [/\bpet\s*friendly\b/i, "Pet friendly"],
  ].filter(([pattern]) => pattern.test(text)).map(([, label]) => label);

  // Avoid matching "Furnished" when only "Semi-furnished" was stated.
  const dedupedAmenities = [...new Set(amenities)].filter((item) =>
    !(item === "Furnished" && amenities.includes("Semi-furnished") && !/\bfully\s+furnished\b/i.test(text))
  );

  const destinationText = extractPlacePhrase(text);

  return {
    maxRent,
    propertyType: pg ? "PG" : null,
    destinationText,
    destinationTypes: [...new Set(destinationTypes)],
    nearbyFacilities: [...new Set(nearbyFacilities)],
    sharingTypes: [...new Set(sharingTypes)],
    amenities: dedupedAmenities,
    travelMode,
    maxTravelTimeMinutes,
    frequency,
  };
};

const parseNaturalLanguageQuery = async (rawText) => {
  const ruleBased = parseNaturalQueryRuleBased(rawText);
  const aiUrl = String(process.env.AI_API_URL || "").trim();
  const aiKey = String(process.env.AI_API_KEY || "").trim();
  const aiModel = String(process.env.AI_MODEL || "gpt-4o-mini").trim();

  if (!aiUrl || !aiKey) {
    return {
      filters: ruleBased,
      parserMode: "rule_based",
      aiConfigured: false,
      aiFallbackReason: null,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const response = await fetch(aiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aiKey}`,
      },
      body: JSON.stringify({
        model: aiModel,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Extract PG rental search preferences as JSON ONLY. Never invent coordinates or travel times. Allowed keys: "
              + "maxRent (number|null), propertyType ('PG'|null), destinationText (string|null), "
              + `destinationTypes (array of ${ALLOWED_DESTINATION_TYPES.join("|")}), `
              + `nearbyFacilities (array of ${ALLOWED_NEARBY.join("|")}), `
              + `sharingTypes (array of ${ALLOWED_SHARING.join("|")}), `
              + `amenities (array of ${ALLOWED_AMENITIES.join("|")}), `
              + `travelMode (${ALLOWED_TRAVEL_MODES.join("|")}), `
              + "maxTravelTimeMinutes (integer|null), "
              + `frequency (${ALLOWED_FREQUENCIES.join("|")}).`,
          },
          { role: "user", content: String(rawText || "").slice(0, 500) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`AI provider returned HTTP ${response.status}`);
    }
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    const parsed = typeof content === "string" ? JSON.parse(content) : null;
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Invalid AI JSON response");
    }

    const pickArray = (value, allowed, fallback) => {
      if (!Array.isArray(value)) return fallback;
      const valid = value.filter((item) => allowed.includes(item));
      return [...new Set([...valid, ...fallback])];
    };

    const aiFilters = {
      maxRent: Number.isFinite(Number(parsed.maxRent)) && Number(parsed.maxRent) >= 500
        ? Math.round(Number(parsed.maxRent))
        : ruleBased.maxRent,
      propertyType: parsed.propertyType === "PG" ? "PG" : ruleBased.propertyType,
      destinationText: typeof parsed.destinationText === "string" && parsed.destinationText.trim().length >= 3
        ? parsed.destinationText.trim().slice(0, 120)
        : ruleBased.destinationText,
      destinationTypes: pickArray(parsed.destinationTypes, ALLOWED_DESTINATION_TYPES, ruleBased.destinationTypes),
      nearbyFacilities: pickArray(parsed.nearbyFacilities, ALLOWED_NEARBY, ruleBased.nearbyFacilities),
      sharingTypes: pickArray(parsed.sharingTypes, ALLOWED_SHARING, ruleBased.sharingTypes),
      amenities: pickArray(parsed.amenities, ALLOWED_AMENITIES, ruleBased.amenities),
      travelMode: ALLOWED_TRAVEL_MODES.includes(parsed.travelMode) ? parsed.travelMode : ruleBased.travelMode,
      maxTravelTimeMinutes: Number.isInteger(Number(parsed.maxTravelTimeMinutes)) && Number(parsed.maxTravelTimeMinutes) > 0
        ? Math.min(360, Number(parsed.maxTravelTimeMinutes))
        : ruleBased.maxTravelTimeMinutes,
      frequency: ALLOWED_FREQUENCIES.includes(parsed.frequency) ? parsed.frequency : ruleBased.frequency,
    };

    return {
      filters: aiFilters,
      parserMode: "ai",
      aiConfigured: true,
      aiFallbackReason: null,
    };
  } catch (error) {
    return {
      filters: ruleBased,
      parserMode: "rule_based",
      aiConfigured: true,
      aiFallbackReason: error?.name === "AbortError" ? "AI parser timed out; used rule-based fallback." : "AI parser unavailable; used rule-based fallback.",
    };
  } finally {
    clearTimeout(timeout);
  }
};

const distanceInKm = haversineKm;

module.exports = {
  ALLOWED_AMENITIES,
  CATEGORY_DISPLAY,
  haversineKm,
  travelMinutesEstimate,
  availableForProperty,
  rentForProperty,
  deriveAutoWeights,
  scoreProperty,
  parseNaturalQueryRuleBased,
  parseNaturalLanguageQuery,
  distanceInKm,
};
