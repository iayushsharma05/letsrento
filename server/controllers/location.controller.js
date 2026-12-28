const mongoose = require("mongoose");
const LocationPreference = require("../models/LocationPreference");
const Property = require("../models/Property");
const { sanitizePublicLocation, publicLocationText } = require("./property.controller");
const {
  GoogleMapsError,
  isGoogleMapsConfigured,
  placeAutocomplete,
  placeDetails,
  nearbyPlaces,
  computeRoute,
  buildMapsLinks,
} = require("../services/googlePlaces.service");
const {
  haversineKm,
  rentForProperty,
  availableForProperty,
  deriveAutoWeights,
  scoreProperty,
  parseNaturalLanguageQuery,
} = require("../services/locationIntelligence.service");

const allowedDestinationTypes = new Set([
  "office", "college", "friend_pg", "gym", "hospital", "temple", "grocery",
  "railway", "metro", "bus", "restaurant", "tea", "pharmacy", "custom",
]);
const allowedFrequency = new Set(["daily", "every_2_3_days", "weekly", "occasionally"]);
const allowedModes = new Set(["walking", "bike", "car", "public_transport"]);
const allowedImportance = new Set(["essential", "preferred", "optional"]);

const formatMapsError = (error, fallbackMessage) => {
  if (error instanceof GoogleMapsError) {
    return {
      status: error.status || 502,
      body: {
        success: false,
        code: error.code,
        message: error.message,
        providerConfigured: isGoogleMapsConfigured(),
      },
    };
  }
  return {
    status: 502,
    body: {
      success: false,
      code: "GOOGLE_ERROR",
      message: fallbackMessage,
      providerConfigured: isGoogleMapsConfigured(),
    },
  };
};

const validateDestination = (destination) => {
  if (!destination || typeof destination !== "object") return "A destination is required.";
  if (!allowedDestinationTypes.has(destination.type)) return "Choose a valid destination type.";
  if (!String(destination.placeName || "").trim()) return "Enter a place name.";
  if (!Array.isArray(destination.location?.coordinates) || destination.location.coordinates.length !== 2) {
    return "Choose a Google Maps location for every destination.";
  }
  const [longitude, latitude] = destination.location.coordinates.map(Number);
  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) {
    return "Destination coordinates are invalid.";
  }
  if (!allowedFrequency.has(destination.frequency)) return "Choose a valid visit frequency.";
  if (!allowedModes.has(destination.travelMode)) return "Choose a valid travel mode.";
  if (!allowedImportance.has(destination.importance)) return "Choose a valid importance level.";
  if (!Number.isInteger(Number(destination.maxTravelTimeMinutes)) || Number(destination.maxTravelTimeMinutes) < 1) {
    return "Enter a maximum preferred travel time.";
  }
  return null;
};

const getAnalysisCoordinates = (property, viewerId) => {
  const raw = property.location?.coordinates;
  if (!Array.isArray(raw) || raw.length !== 2) return { coordinates: null, precision: "none" };
  const [lng, lat] = raw.map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { coordinates: null, precision: "none" };

  const sharing = property.locationSharing || "approximate";
  const isOwner = viewerId && String(viewerId) === String(property.owner);
  if (sharing === "hidden" && !isOwner) {
    return { coordinates: null, precision: "hidden" };
  }
  if (sharing === "exact" || isOwner) {
    return { coordinates: [lng, lat], precision: "exact" };
  }
  // Approximate listings never expose exact coordinates to non-owners for analysis/triangulation.
  return {
    coordinates: [Number(lng.toFixed(2)), Number(lat.toFixed(2))],
    precision: "approximate",
  };
};

const sanitizePropertyForClient = (property, viewerId, primaryDest = null) => {
  const sharing = property.locationSharing || "approximate";
  const isOwner = viewerId && String(viewerId) === String(property.owner);
  const copy = { ...property };

  // Strip renter/booking PII from physicalRooms while retaining safe availability counts.
  if (Array.isArray(copy.physicalRooms)) {
    const availableRooms = copy.physicalRooms.filter((room) => {
      if (room.manualBlocked) return false;
      const activeCount = (room.bookings || []).filter((b) => b.status === "active").length;
      if (!room.sharingType) return activeCount === 0;
      return activeCount < (room.capacity || 0);
    }).length;
    copy.pgAvailableRoomsCount = availableRooms;
    delete copy.physicalRooms;
  }

  let mapLinks = { openInMapsLink: null, directionsLink: null };
  if (!isOwner) {
    sanitizePublicLocation(copy);
  }
  const publicCoords = copy.location?.coordinates;
  const publicPlaceId = (sharing === "exact" || isOwner) ? (copy.googlePlaceId || "") : "";
  if (Array.isArray(publicCoords) && publicCoords.length === 2) {
    mapLinks = buildMapsLinks(
      publicCoords,
      publicPlaceId,
      primaryDest?.location?.coordinates || null,
      primaryDest?.travelMode || "bike"
    );
  } else if (sharing !== "hidden" || isOwner) {
    const fallbackLabel = publicLocationText(copy);
    if (fallbackLabel && fallbackLabel !== "Location") {
      const openUrl = new URL("https://www.google.com/maps/search/");
      openUrl.searchParams.set("api", "1");
      openUrl.searchParams.set("query", fallbackLabel);
      mapLinks.openInMapsLink = openUrl.toString();
    }
  }

  return {
    property: copy,
    locationPrecision: isOwner && sharing !== "exact" ? "exact" : sharing,
    mapLinks,
  };
};

const enrichAndRankProperties = async (properties, preferences, {
  requestedNearbyCategories = [],
  viewerId = null,
  includeNearby = true,
  includeRoutes = true,
} = {}) => {
  const destinations = Array.isArray(preferences?.destinations) ? preferences.destinations : [];
  const mapsConfigured = isGoogleMapsConfigured();
  const maxEnrich = 8;
  let googleApiWarning = null;

  // Initial lightweight pass using DB data + straight-line distance so we enrich the best candidates first.
  const preScored = properties
    .map((property) => {
      const { coordinates, precision } = getAnalysisCoordinates(property, viewerId);
      const analysisProperty = coordinates
        ? { ...property, location: { type: "Point", coordinates } }
        : { ...property, location: undefined };
      const base = scoreProperty(analysisProperty, preferences, { requestedNearbyCategories });
      return { property, analysisProperty, coordinates, precision, base };
    })
    .filter((item) => item.base.available && item.base.score > 0)
    .sort((a, b) => b.base.score - a.base.score);

  const enriched = await Promise.all(preScored.slice(0, 20).map(async (item, index) => {
    const shouldEnrich = mapsConfigured && item.coordinates && index < maxEnrich;
    const routesByDestIndex = {};
    let nearbyList = null;

    if (shouldEnrich) {
      const tasks = [];
      if (includeRoutes && destinations.length > 0) {
        destinations.slice(0, 2).forEach((destination, destIndex) => {
          if (!Array.isArray(destination.location?.coordinates) || destination.location.coordinates.length !== 2) return;
          tasks.push(
            computeRoute(item.coordinates, destination.location.coordinates, destination.travelMode || "bike")
              .then((route) => {
                if (route) routesByDestIndex[destIndex] = route;
              })
              .catch((error) => {
                if (!googleApiWarning && error instanceof GoogleMapsError) {
                  googleApiWarning = error.message;
                }
              })
          );
        });
      }
      if (includeNearby) {
        tasks.push(
          nearbyPlaces(item.coordinates, {
            radiusMeters: 2500,
            categories: requestedNearbyCategories.length ? requestedNearbyCategories : null,
            maxPerCategory: requestedNearbyCategories.length ? 3 : 2,
          })
            .then((places) => {
              nearbyList = places.map((facility) => {
                const straightLineKm = haversineKm(item.coordinates, facility.location);
                return {
                  ...facility,
                  straightLineDistanceKm: Number.isFinite(straightLineKm) ? Number(straightLineKm.toFixed(2)) : null,
                };
              }).sort((a, b) => (a.straightLineDistanceKm ?? 999) - (b.straightLineDistanceKm ?? 999));
            })
            .catch((error) => {
              if (!googleApiWarning && error instanceof GoogleMapsError) {
                googleApiWarning = error.message;
              }
            })
        );
      }
      await Promise.all(tasks);
    }

    const result = scoreProperty(item.analysisProperty, preferences, {
      routesByDestIndex,
      nearbyFacilities: nearbyList,
      requestedNearbyCategories,
    });
    const sanitized = sanitizePropertyForClient(item.property, viewerId, destinations[0] || null);

    // Group top nearby highlights by category for clean UI display.
    const nearbyHighlights = {};
    if (Array.isArray(nearbyList)) {
      for (const place of nearbyList) {
        if (!nearbyHighlights[place.category]) nearbyHighlights[place.category] = place;
      }
    }

    return {
      property: sanitized.property,
      locationPrecision: sanitized.locationPrecision,
      openInMapsLink: sanitized.mapLinks.openInMapsLink,
      directionsLink: sanitized.mapLinks.directionsLink,
      score: result.score,
      confidence: result.confidence,
      reasons: result.reasons,
      rent: result.rent,
      available: result.available,
      commuteMinutes: result.commuteMinutes,
      commuteDetails: result.commuteDetails,
      distanceToPrimaryKm: result.distanceToPrimaryKm,
      nearbySummary: result.nearbySummary,
      nearbyHighlights: Object.values(nearbyHighlights).slice(0, 7),
      nearbyFacilities: Array.isArray(nearbyList) ? nearbyList.slice(0, 14) : [],
      monthlyTravelCost: result.monthlyTravelCost,
      estimatedMonthlyTotal: result.estimatedMonthlyTotal,
      priorityWeights: result.priorityWeights,
    };
  }));

  const ranked = enriched
    .filter((item) => item.available && item.score > 0)
    .sort((a, b) => b.score - a.score);

  return { ranked, googleApiWarning };
};

const savePreferences = async (req, res) => {
  try {
    const {
      destinations = [],
      budget,
      workingDaysPerMonth,
      returnJourney,
      costPerJourney,
      desiredPropertyTypes,
      desiredSharingTypes,
      requiredAmenities,
      preferredAmenities,
      consentSavedLocations,
    } = req.body;
    if (!Array.isArray(destinations)) {
      return res.status(400).json({ success: false, message: "Destinations must be a list." });
    }
    for (const destination of destinations) {
      const error = validateDestination(destination);
      if (error) return res.status(400).json({ success: false, message: error });
    }
    const cleanBudget = budget === "" || budget === null || budget === undefined ? null : Number(budget);
    const cleanCost = costPerJourney === "" || costPerJourney === null || costPerJourney === undefined ? null : Number(costPerJourney);
    if (cleanBudget !== null && (!Number.isFinite(cleanBudget) || cleanBudget < 0)) {
      return res.status(400).json({ success: false, message: "Enter a valid monthly budget." });
    }
    if (cleanCost !== null && (!Number.isFinite(cleanCost) || cleanCost < 0)) {
      return res.status(400).json({ success: false, message: "Enter a valid one-way trip cost." });
    }
    const cleanDays = workingDaysPerMonth != null ? Math.min(31, Math.max(1, Number(workingDaysPerMonth) || 26)) : 26;
    const autoWeights = deriveAutoWeights({
      destinations,
      budget: cleanBudget,
      requiredAmenities: Array.isArray(requiredAmenities) ? requiredAmenities : [],
      preferredAmenities: Array.isArray(preferredAmenities) ? preferredAmenities : [],
    });

    const update = {
      tenant: req.auth.userId,
      consentSavedLocations: consentSavedLocations !== false,
      destinations,
      weights: autoWeights,
      budget: cleanBudget,
      workingDaysPerMonth: cleanDays,
      ...(returnJourney != null ? { returnJourney: Boolean(returnJourney) } : {}),
      costPerJourney: cleanCost,
      ...(Array.isArray(desiredPropertyTypes) ? { desiredPropertyTypes } : {}),
      ...(Array.isArray(desiredSharingTypes) ? { desiredSharingTypes } : {}),
      ...(Array.isArray(requiredAmenities) ? { requiredAmenities } : {}),
      ...(Array.isArray(preferredAmenities) ? { preferredAmenities } : {}),
    };
    const preference = await LocationPreference.findOneAndUpdate(
      { tenant: req.auth.userId },
      { $set: update },
      { upsert: true, returnDocument: "after", runValidators: true }
    );
    return res.status(200).json({ success: true, preferences: preference });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: "Location preferences are invalid." });
    }
    return res.status(500).json({ success: false, message: "Could not save location preferences." });
  }
};

const getPreferences = async (req, res) => {
  try {
    const preference = await LocationPreference.findOne({ tenant: req.auth.userId }).lean();
    return res.json({ success: true, preferences: preference });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load location preferences." });
  }
};

const patchDestination = async (req, res) => {
  try {
    const preference = await LocationPreference.findOne({ tenant: req.auth.userId });
    if (!preference) return res.status(404).json({ success: false, message: "Save location preferences first." });
    const destination = preference.destinations.id(req.params.id);
    if (!destination) return res.status(404).json({ success: false, message: "Destination not found." });
    const next = { ...destination.toObject(), ...req.body };
    const error = validateDestination(next);
    if (error) return res.status(400).json({ success: false, message: error });
    destination.set(next);
    preference.weights = deriveAutoWeights(preference.toObject());
    await preference.save();
    return res.json({ success: true, preferences: preference });
  } catch {
    return res.status(400).json({ success: false, message: "Could not update this destination." });
  }
};

const deleteDestination = async (req, res) => {
  try {
    const preference = await LocationPreference.findOne({ tenant: req.auth.userId });
    if (!preference) return res.status(404).json({ success: false, message: "Saved preferences not found." });
    const destination = preference.destinations.id(req.params.id);
    if (!destination) return res.status(404).json({ success: false, message: "Destination not found." });
    destination.deleteOne();
    preference.weights = deriveAutoWeights(preference.toObject());
    await preference.save();
    return res.json({ success: true, preferences: preference });
  } catch {
    return res.status(500).json({ success: false, message: "Could not remove destination." });
  }
};

const locationAnalysis = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    const property = await Property.findById(req.params.id).lean();
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });

    const viewerId = req.auth?.userId;
    const { coordinates, precision } = getAnalysisCoordinates(property, viewerId);
    if (precision === "hidden") {
      return res.status(403).json({
        success: false,
        message: "Exact property location analysis is restricted by the owner.",
      });
    }
    if (!coordinates) {
      return res.json({
        success: true,
        providerConfigured: isGoogleMapsConfigured(),
        locationPrecision: precision,
        facilities: [],
        message: "This property has no verified coordinates.",
      });
    }

    const radiusMeters = Math.min(10000, Math.max(500, Number(req.body?.radiusMeters) || 2500));
    const facilities = await nearbyPlaces(coordinates, { radiusMeters, maxPerCategory: 4 });
    const enrichedFacilities = facilities.map((facility) => {
      const straightLineKm = haversineKm(coordinates, facility.location);
      return {
        ...facility,
        straightLineDistanceKm: Number.isFinite(straightLineKm) ? Number(straightLineKm.toFixed(2)) : null,
        walkingTimeMinutes: null,
        drivingTimeMinutes: null,
        routeDistanceKm: null,
        routeSource: null,
      };
    }).sort((a, b) => (a.straightLineDistanceKm ?? 999) - (b.straightLineDistanceKm ?? 999));

    // Fetch real Google Routes walking time for the closest place per unique category (max 7 calls).
    const seenCats = new Set();
    const routeTargets = enrichedFacilities.filter((item) => {
      if (seenCats.has(item.category)) return false;
      seenCats.add(item.category);
      return true;
    }).slice(0, 7);

    await Promise.allSettled(routeTargets.map(async (item) => {
      const route = await computeRoute(coordinates, item.location, "walking");
      if (route) {
        item.routeDistanceKm = route.distanceKm;
        item.walkingTimeMinutes = route.durationMinutes;
        item.routeSource = "google_routes";
      }
    }));

    const isOwner = viewerId && String(viewerId) === String(property.owner);
    const mapLinks = buildMapsLinks(
      coordinates,
      (precision === "exact" || isOwner) ? (property.googlePlaceId || "") : "",
      null,
      "walking"
    );

    return res.json({
      success: true,
      providerConfigured: isGoogleMapsConfigured(),
      locationPrecision: precision,
      openInMapsLink: mapLinks.openInMapsLink,
      directionsLink: mapLinks.directionsLink,
      facilities: enrichedFacilities,
    });
  } catch (error) {
    const mapped = formatMapsError(error, "Nearby place analysis is temporarily unavailable.");
    return res.status(mapped.status).json({ ...mapped.body, facilities: [] });
  }
};

const recommendations = async (req, res) => {
  try {
    const preference = await LocationPreference.findOne({ tenant: req.auth.userId }).lean() || {
      destinations: [],
      budget: null,
      desiredPropertyTypes: ["PG"],
      desiredSharingTypes: [],
      requiredAmenities: [],
      preferredAmenities: [],
    };
    const requestedRadiusKm = Math.min(100, Math.max(1, Number(req.body.radiusKm) || 35));
    const query = {
      status: { $in: ["approved", null] },
      isAvailable: { $ne: false },
      owner: { $ne: req.auth.userId },
    };
    if (preference.desiredPropertyTypes?.length) {
      query.propertyType = { $in: preference.desiredPropertyTypes };
    }

    const properties = await Property.find(query).sort({ createdAt: -1 }).limit(60).lean();
    const center = req.body.center?.coordinates;
    const filterCenter = Array.isArray(center) && center.length === 2 ? center.map(Number) : null;

    const eligible = properties.filter((property) => {
      if (filterCenter && Number.isFinite(filterCenter[0]) && Number.isFinite(filterCenter[1])) {
        const dist = haversineKm(property.location?.coordinates, filterCenter);
        if (!Number.isFinite(dist) || dist > requestedRadiusKm) return false;
      }
      if (!availableForProperty(property, preference)) return false;
      if (preference.desiredSharingTypes?.length) {
        if (property.propertyType !== "PG") return false;
        const sharingTypes = [
          ...(property.roomTypes || []).map((room) => room.sharingType),
          ...(property.sharingRates || []).map((room) => room.sharing),
          ...(property.roomOptions || []).map((room) => room.sharing),
        ];
        if (!sharingTypes.some((sharing) => preference.desiredSharingTypes.includes(sharing))) return false;
      }
      if (preference.requiredAmenities?.length) {
        const roomFlags = new Set(property.amenities || []);
        for (const room of property.roomTypes || []) {
          if (room.wifi) roomFlags.add("Wi-Fi");
          if (room.airConditioning) roomFlags.add("Air conditioning");
          if (room.foodAvailable) roomFlags.add("Food available");
          if (room.furnishing === "Furnished") roomFlags.add("Furnished");
        }
        if (!preference.requiredAmenities.every((amenity) => roomFlags.has(amenity))) return false;
      }
      return true;
    });

    const { ranked, googleApiWarning } = await enrichAndRankProperties(eligible, preference, {
      viewerId: req.auth.userId,
      includeNearby: true,
      includeRoutes: true,
    });

    return res.json({
      success: true,
      providerConfigured: isGoogleMapsConfigured(),
      googleApiWarning,
      priorityWeights: deriveAutoWeights(preference),
      recommendations: ranked,
    });
  } catch (error) {
    console.error("Location recommendations failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not calculate location recommendations." });
  }
};

const compareProperties = async (req, res) => {
  try {
    if (!Array.isArray(req.body.propertyIds) || req.body.propertyIds.length < 1 || req.body.propertyIds.length > 3) {
      return res.status(400).json({ success: false, message: "Choose between 1 and 3 properties to compare." });
    }
    const validIds = req.body.propertyIds.filter((id) => mongoose.isValidObjectId(id));
    if (!validIds.length) {
      return res.status(400).json({ success: false, message: "Provide valid property IDs to compare." });
    }
    const preference = await LocationPreference.findOne({ tenant: req.auth.userId }).lean() || {};
    const properties = await Property.find({ _id: { $in: validIds }, status: { $in: ["approved", null] } }).lean();
    const comparisons = properties.map((property) => {
      const { coordinates } = getAnalysisCoordinates(property, req.auth.userId);
      const analysisProperty = coordinates
        ? { ...property, location: { type: "Point", coordinates } }
        : { ...property, location: undefined };
      const result = scoreProperty(analysisProperty, preference);
      const sanitized = sanitizePropertyForClient(property, req.auth.userId);
      return {
        propertyId: sanitized.property._id,
        title: sanitized.property.title,
        locationPrecision: sanitized.locationPrecision,
        openInMapsLink: sanitized.mapLinks.openInMapsLink,
        rent: result.rent,
        available: result.available,
        score: result.score,
        reasons: result.reasons,
      };
    }).sort((a, b) => b.score - a.score);
    return res.json({ success: true, comparisons, bestMatchPropertyId: comparisons[0]?.propertyId || null });
  } catch {
    return res.status(400).json({ success: false, message: "Could not compare these properties." });
  }
};

const placeSearch = async (req, res) => {
  try {
    const query = String(req.query.query || "").trim();
    if (!query || query.length < 2) {
      return res.json({ success: true, places: [], providerConfigured: isGoogleMapsConfigured() });
    }
    const predictions = await placeAutocomplete(query);
    return res.json({
      success: true,
      places: predictions,
      providerConfigured: true,
    });
  } catch (error) {
    const mapped = formatMapsError(error, "Google Places search is temporarily unavailable.");
    return res.status(mapped.status).json({ ...mapped.body, places: [] });
  }
};

const resolvePlace = async (req, res) => {
  try {
    const placeId = String(req.query.placeId || "").trim();
    if (!placeId) return res.status(400).json({ success: false, message: "Choose a place." });
    const place = await placeDetails(placeId);
    if (!place) return res.status(404).json({ success: false, message: "That place could not be resolved." });
    return res.json({ success: true, place, providerConfigured: true });
  } catch (error) {
    const mapped = formatMapsError(error, "Google Places resolution is temporarily unavailable.");
    return res.status(mapped.status).json(mapped.body);
  }
};

const naturalLanguageSearch = async (req, res) => {
  try {
    const text = String(req.body.query || "").trim();
    const selectedPlaceId = String(req.body.selectedPlaceId || "").trim();
    if (!text || text.length > 500) {
      return res.status(400).json({ success: false, message: "Enter a location search of 500 characters or fewer." });
    }

    const preference = await LocationPreference.findOne({ tenant: req.auth.userId }).lean();
    const {
      filters,
      parserMode,
      aiConfigured,
      aiFallbackReason,
    } = await parseNaturalLanguageQuery(text);

    const matchingSavedDestinations = (preference?.destinations || []).filter((destination) =>
      filters.destinationTypes.includes(destination.type)
    );

    let placeCandidates = [];
    let resolvedPlace = null;
    let googlePlacesError = null;
    let googlePlacesUnavailable = false;

    if (selectedPlaceId) {
      try {
        resolvedPlace = await placeDetails(selectedPlaceId);
      } catch (error) {
        googlePlacesUnavailable = true;
        googlePlacesError = error instanceof GoogleMapsError ? error.message : "Could not resolve the selected place.";
      }
    } else if (filters.destinationText) {
      try {
        placeCandidates = await placeAutocomplete(filters.destinationText);
        if (placeCandidates.length === 1) {
          resolvedPlace = await placeDetails(placeCandidates[0].placeId);
        } else if (placeCandidates.length > 1) {
          // Auto-resolve when exactly one candidate matches the typed name cleanly.
          const targetLower = filters.destinationText.toLowerCase();
          const exactMatches = placeCandidates.filter(
            (candidate) => (candidate.mainText || candidate.name || "").trim().toLowerCase() === targetLower
          );
          if (exactMatches.length === 1) {
            resolvedPlace = await placeDetails(exactMatches[0].placeId);
            placeCandidates = [];
          }
        }
      } catch (error) {
        googlePlacesUnavailable = true;
        googlePlacesError = error instanceof GoogleMapsError ? error.message : "Google Places lookup failed.";
      }
    }

    const combinedDestinations = [
      ...matchingSavedDestinations.map((destination) => ({
        ...destination,
        frequency: filters.frequency || destination.frequency,
        travelMode: filters.travelMode || destination.travelMode,
        ...(filters.maxTravelTimeMinutes ? { maxTravelTimeMinutes: filters.maxTravelTimeMinutes } : {}),
      })),
      ...(resolvedPlace ? [{
        type: filters.destinationTypes[0] || "custom",
        placeName: resolvedPlace.name,
        placeId: resolvedPlace.placeId,
        location: { type: "Point", coordinates: resolvedPlace.location },
        frequency: filters.frequency || "daily",
        travelMode: filters.travelMode || "bike",
        maxTravelTimeMinutes: filters.maxTravelTimeMinutes || 45,
        importance: filters.maxTravelTimeMinutes ? "essential" : "preferred",
      }] : []),
    ];

    const effectiveBudget = filters.maxRent || Number(preference?.budget) || null;
    const effectiveSharing = filters.sharingTypes.length ? filters.sharingTypes : (preference?.desiredSharingTypes || []);
    const effectiveAmenities = [...new Set([...(filters.amenities || []), ...(preference?.requiredAmenities || [])])];

    const effectivePreferences = {
      ...(preference || {}),
      budget: effectiveBudget,
      desiredPropertyTypes: filters.propertyType ? [filters.propertyType] : ["PG"],
      desiredSharingTypes: effectiveSharing,
      requiredAmenities: effectiveAmenities,
      preferredAmenities: preference?.preferredAmenities || [],
      nearbyFacilities: filters.nearbyFacilities || [],
      destinations: combinedDestinations,
    };

    const mongoQuery = {
      status: { $in: ["approved", null] },
      isAvailable: { $ne: false },
      ...(effectivePreferences.desiredPropertyTypes.length ? { propertyType: { $in: effectivePreferences.desiredPropertyTypes } } : {}),
    };

    let properties = await Property.find(mongoQuery).sort({ createdAt: -1 }).limit(60).lean();

    // Filter by actual starting rent for the requested sharing type (instead of raw base rent only).
    if (effectiveBudget) {
      properties = properties.filter((property) => {
        const effectiveRent = rentForProperty(property, effectivePreferences);
        return Number.isFinite(effectiveRent) && effectiveRent <= effectiveBudget;
      });
    }

    if (effectiveSharing.length) {
      properties = properties.filter((property) => {
        const sharingList = [
          ...(property.roomTypes || []).map((room) => room.sharingType),
          ...(property.sharingRates || []).map((room) => room.sharing),
          ...(property.roomOptions || []).map((room) => room.sharing),
        ];
        return sharingList.some((sharing) => effectiveSharing.includes(sharing));
      });
    }

    // Generous 35 km radius so suburban campuses (e.g., Chanakya University Devanahalli -> Kogilu) still surface real listings with real route durations.
    let outsidePreferredRadius = false;
    if (resolvedPlace?.location) {
      const within35 = properties.filter((property) => {
        const { coordinates } = getAnalysisCoordinates(property, req.auth.userId);
        const dist = haversineKm(coordinates, resolvedPlace.location);
        return Number.isFinite(dist) && dist <= 35;
      });
      if (within35.length > 0) {
        properties = within35;
      } else if (properties.length > 0) {
        outsidePreferredRadius = true;
      }
    }

    const { ranked, googleApiWarning } = await enrichAndRankProperties(properties, effectivePreferences, {
      requestedNearbyCategories: filters.nearbyFacilities || [],
      viewerId: req.auth.userId,
      includeNearby: true,
      includeRoutes: true,
    });

    return res.json({
      success: true,
      parserMode,
      aiConfigured,
      aiFallbackReason,
      providerConfigured: isGoogleMapsConfigured(),
      googlePlacesUnavailable,
      googlePlacesError: googlePlacesError || googleApiWarning,
      outsidePreferredRadius,
      validatedFilters: {
        ...filters,
        effectiveBudget,
        effectiveSharing,
        effectiveAmenities,
        resolvedPlace,
      },
      resolvedPlace,
      ambiguousPlaces: placeCandidates.length > 1 ? placeCandidates.slice(0, 5) : [],
      priorityWeights: deriveAutoWeights(effectivePreferences),
      results: ranked,
    });
  } catch (error) {
    console.error("Natural-language location search failed:", error?.name || "Error", error?.message || "");
    return res.status(500).json({
      success: false,
      message: "Search could not be completed. Check that the API and database are running.",
    });
  }
};

module.exports = {
  savePreferences,
  getPreferences,
  patchDestination,
  deleteDestination,
  locationAnalysis,
  recommendations,
  compareProperties,
  placeSearch,
  resolvePlace,
  naturalLanguageSearch,
};
