const GOOGLE_TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 250;

const detailsCache = new Map();
const nearbyCache = new Map();
const routeCache = new Map();

class GoogleMapsError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "GoogleMapsError";
    this.code = code;
    this.status = status;
  }
}

const getCached = (cache, key) => {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
};

const setCached = (cache, key, value, ttlMs) => {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
};

const getApiKey = () => {
  const key = String(process.env.GOOGLE_MAPS_SERVER_API_KEY || "").trim();
  if (!key) {
    throw new GoogleMapsError(
      "MISSING_KEY",
      "GOOGLE_MAPS_SERVER_API_KEY is not configured on the server. Add it to server/.env and enable Places API (New) and Routes API.",
      503
    );
  }
  return key;
};

const isGoogleMapsConfigured = () => Boolean(String(process.env.GOOGLE_MAPS_SERVER_API_KEY || "").trim());

const classifyGoogleError = (status, data, apiLabel) => {
  const errorObj = data?.error || {};
  const errorStatus = String(errorObj.status || "").toUpperCase();
  const errorMessage = String(errorObj.message || data?.error_message || "");
  const reasons = (Array.isArray(errorObj.details) ? errorObj.details : [])
    .map((item) => String(item?.reason || "").toUpperCase());

  if (reasons.includes("API_KEY_INVALID") || /api key not valid|invalid api key/i.test(errorMessage)) {
    return new GoogleMapsError(
      "INVALID_KEY",
      "GOOGLE_MAPS_SERVER_API_KEY is invalid. Verify the server key in Google Cloud Console.",
      502
    );
  }
  if (
    reasons.includes("SERVICE_DISABLED") ||
    /has not been used in project|is disabled|legacy api/i.test(errorMessage)
  ) {
    return new GoogleMapsError(
      "API_DISABLED",
      `${apiLabel} is not enabled for the configured Google Cloud project. Enable ${apiLabel} in Google Cloud Console.`,
      502
    );
  }
  if (reasons.includes("BILLING_DISABLED") || /billing/i.test(errorMessage)) {
    return new GoogleMapsError(
      "BILLING_REQUIRED",
      `Google Cloud billing is not enabled for ${apiLabel}.`,
      502
    );
  }
  if (
    status === 429 ||
    errorStatus === "RESOURCE_EXHAUSTED" ||
    reasons.includes("RATE_LIMIT_EXCEEDED") ||
    /quota|rate limit/i.test(errorMessage)
  ) {
    return new GoogleMapsError(
      "QUOTA_EXCEEDED",
      `${apiLabel} quota limit reached. Please try again shortly.`,
      429
    );
  }
  if (status === 403 || errorStatus === "PERMISSION_DENIED") {
    return new GoogleMapsError(
      "PERMISSION_DENIED",
      `${apiLabel} request was denied. Check API key restrictions and enabled APIs in Google Cloud Console.`,
      502
    );
  }
  return new GoogleMapsError(
    "HTTP_ERROR",
    `${apiLabel} returned an error (${status || errorStatus || "unknown"}).`,
    502
  );
};

const requestJson = async (url, { method = "GET", headers = {}, body, apiLabel = "Google Maps API" } = {}) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw classifyGoogleError(response.status, data, apiLabel);
    }
    if (!data || typeof data !== "object") {
      throw new GoogleMapsError("INVALID_RESPONSE", `${apiLabel} returned an unexpected response.`, 502);
    }
    return data;
  } catch (error) {
    if (error instanceof GoogleMapsError) throw error;
    if (error?.name === "AbortError") {
      throw new GoogleMapsError("NETWORK_ERROR", `${apiLabel} timed out. Please try again.`, 504);
    }
    throw new GoogleMapsError("NETWORK_ERROR", `Could not reach ${apiLabel}. Check server network access.`, 502);
  } finally {
    clearTimeout(timeout);
  }
};

const placeAutocomplete = async (text, { regionCode = "IN", limit = 6 } = {}) => {
  const input = String(text || "").trim();
  if (!input) return [];
  const key = getApiKey();
  const data = await requestJson("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    apiLabel: "Places API (New)",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
    },
    body: {
      input,
      regionCode,
      languageCode: "en",
      // Bias slightly toward Bengaluru when unambiguous local names are entered, without restricting India-wide lookup.
      locationBias: {
        circle: {
          center: { latitude: 12.9716, longitude: 77.5946 },
          radius: 50000,
        },
      },
    },
  });

  const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
  return suggestions
    .map((item) => item.placePrediction)
    .filter((prediction) => prediction?.placeId)
    .slice(0, limit)
    .map((prediction) => ({
      placeId: prediction.placeId,
      name: prediction.text?.text || prediction.structuredFormat?.mainText?.text || "",
      mainText: prediction.structuredFormat?.mainText?.text || prediction.text?.text || "",
      secondaryText: prediction.structuredFormat?.secondaryText?.text || "",
      types: Array.isArray(prediction.types) ? prediction.types : [],
    }))
    .filter((item) => item.name);
};

const placeDetails = async (placeId) => {
  const id = String(placeId || "").trim();
  if (!id) return null;
  const cached = getCached(detailsCache, id);
  if (cached !== undefined) return cached;

  const key = getApiKey();
  const data = await requestJson(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`, {
    method: "GET",
    apiLabel: "Places API (New)",
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "id,displayName,formattedAddress,location,types",
    },
  });

  const lat = Number(data.location?.latitude);
  const lng = Number(data.location?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const result = {
    placeId: data.id || id,
    name: data.displayName?.text || data.formattedAddress || id,
    formattedAddress: data.formattedAddress || "",
    location: [lng, lat],
    types: Array.isArray(data.types) ? data.types : [],
  };
  setCached(detailsCache, id, result, 60 * 60 * 1000);
  return result;
};

const CATEGORY_GROUPS = [
  { key: "essentials", includedTypes: ["grocery_store", "supermarket", "pharmacy"] },
  { key: "food_tea", includedTypes: ["restaurant", "cafe", "tea_house"] },
  { key: "health_temple", includedTypes: ["hospital", "hindu_temple"] },
  { key: "transport", includedTypes: ["bus_stop", "bus_station", "subway_station", "train_station"] },
];

const CATEGORY_LABELS = {
  grocery: "Grocery store",
  pharmacy: "Pharmacy",
  temple: "Temple",
  tea: "Tea stall / Cafe",
  restaurant: "Restaurant",
  hospital: "Hospital",
  bus: "Bus stop",
  metro: "Metro station",
  railway: "Railway station",
};

const mapPlaceToCategories = (place) => {
  const types = new Set([place.primaryType, ...(Array.isArray(place.types) ? place.types : [])].filter(Boolean));
  const name = String(place.displayName?.text || "").toLowerCase();
  const matched = new Set();

  if (types.has("grocery_store") || types.has("supermarket") || types.has("convenience_store")) matched.add("grocery");
  if (types.has("pharmacy") || types.has("drugstore")) matched.add("pharmacy");
  if (types.has("hindu_temple") || types.has("place_of_worship")) matched.add("temple");
  if (types.has("hospital") || types.has("medical_clinic")) matched.add("hospital");
  if (types.has("tea_house") || /\b(tea|chai)\b/i.test(name)) matched.add("tea");
  if ((types.has("cafe") || types.has("coffee_shop")) && !matched.has("tea")) matched.add("tea");
  if (types.has("restaurant") || types.has("indian_restaurant") || types.has("fast_food_restaurant") || types.has("meal_takeaway")) {
    matched.add("restaurant");
  }
  if (types.has("bus_stop") || types.has("bus_station")) matched.add("bus");
  if (types.has("subway_station")) matched.add("metro");
  if (types.has("train_station") || types.has("transit_station")) {
    if (!matched.has("bus") && !matched.has("metro")) matched.add("railway");
  }
  if (matched.size === 0 && types.has("train_station")) matched.add("railway");

  return [...matched];
};

const roundCoord = (value) => Number(value).toFixed(4);

const buildMapsLinks = (destinationCoords, placeId = "", originCoords = null, travelMode = "bike") => {
  const hasDest = Array.isArray(destinationCoords) && destinationCoords.length === 2
    && Number.isFinite(Number(destinationCoords[0])) && Number.isFinite(Number(destinationCoords[1]));
  if (!hasDest) return { openInMapsLink: null, directionsLink: null };

  const [destLng, destLat] = destinationCoords.map(Number);
  const openUrl = new URL("https://www.google.com/maps/search/");
  openUrl.searchParams.set("api", "1");
  openUrl.searchParams.set("query", `${destLat},${destLng}`);
  if (placeId) openUrl.searchParams.set("query_place_id", placeId);

  const dirUrl = new URL("https://www.google.com/maps/dir/");
  dirUrl.searchParams.set("api", "1");
  dirUrl.searchParams.set("destination", `${destLat},${destLng}`);
  if (placeId) dirUrl.searchParams.set("destination_place_id", placeId);
  if (
    Array.isArray(originCoords) && originCoords.length === 2
    && Number.isFinite(Number(originCoords[0])) && Number.isFinite(Number(originCoords[1]))
  ) {
    dirUrl.searchParams.set("origin", `${Number(originCoords[1])},${Number(originCoords[0])}`);
  }
  const dirModeMap = {
    walking: "walking",
    bike: "two_wheeler",
    car: "driving",
    public_transport: "transit",
  };
  if (dirModeMap[travelMode]) dirUrl.searchParams.set("travelmode", dirModeMap[travelMode]);

  return {
    openInMapsLink: openUrl.toString(),
    directionsLink: dirUrl.toString(),
  };
};

const nearbyPlaces = async (coordinates, { radiusMeters = 2500, categories = null, maxPerCategory = 4 } = {}) => {
  if (!Array.isArray(coordinates) || coordinates.length !== 2) return [];
  const [longitude, latitude] = coordinates.map(Number);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return [];

  const radius = Math.min(50000, Math.max(200, Number(radiusMeters) || 2500));
  const wanted = Array.isArray(categories) && categories.length ? [...new Set(categories)].sort() : null;
  const cacheKey = `${roundCoord(latitude)},${roundCoord(longitude)}:${radius}:${wanted ? wanted.join(",") : "all"}:${maxPerCategory}`;
  const cached = getCached(nearbyCache, cacheKey);
  if (cached !== undefined) return cached;

  const key = getApiKey();
  const groupRequests = CATEGORY_GROUPS.filter((group) => {
    if (!wanted) return true;
    return group.includedTypes.some((type) => {
      if (wanted.includes("grocery") && ["grocery_store", "supermarket"].includes(type)) return true;
      if (wanted.includes("pharmacy") && type === "pharmacy") return true;
      if (wanted.includes("temple") && type === "hindu_temple") return true;
      if (wanted.includes("tea") && ["cafe", "tea_house"].includes(type)) return true;
      if (wanted.includes("restaurant") && type === "restaurant") return true;
      if (wanted.includes("hospital") && type === "hospital") return true;
      if (wanted.includes("bus") && ["bus_stop", "bus_station"].includes(type)) return true;
      if (wanted.includes("metro") && type === "subway_station") return true;
      if (wanted.includes("railway") && type === "train_station") return true;
      if (wanted.includes("transport") && ["bus_stop", "bus_station", "subway_station", "train_station"].includes(type)) return true;
      return false;
    });
  });

  const settled = await Promise.allSettled(groupRequests.map((group) =>
    requestJson("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      apiLabel: "Places API (New)",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType,places.rating,places.userRatingCount",
      },
      body: {
        includedTypes: group.includedTypes,
        maxResultCount: 15,
        rankPreference: "DISTANCE",
        languageCode: "en",
        locationRestriction: {
          circle: {
            center: { latitude, longitude },
            radius,
          },
        },
      },
    })
  ));

  const fulfilled = settled.filter((item) => item.status === "fulfilled");
  if (fulfilled.length === 0 && settled.length > 0) {
    throw settled[0].reason;
  }

  const seenByCategory = new Map();
  const seenPlaceIds = new Set();
  const output = [];

  for (const result of fulfilled) {
    const places = Array.isArray(result.value?.places) ? result.value.places : [];
    for (const place of places) {
      const id = place.id;
      const lat = Number(place.location?.latitude);
      const lng = Number(place.location?.longitude);
      if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const matchedCategories = mapPlaceToCategories(place);
      const primaryCategory = wanted
        ? matchedCategories.find((cat) => wanted.includes(cat) || (wanted.includes("transport") && ["bus", "metro", "railway"].includes(cat)))
        : matchedCategories[0];
      if (!primaryCategory) continue;

      const count = seenByCategory.get(primaryCategory) || 0;
      if (count >= maxPerCategory) continue;
      if (seenPlaceIds.has(`${primaryCategory}:${id}`)) continue;

      seenPlaceIds.add(`${primaryCategory}:${id}`);
      seenByCategory.set(primaryCategory, count + 1);
      const links = buildMapsLinks([lng, lat], id, coordinates, "walking");
      output.push({
        category: primaryCategory,
        categoryLabel: CATEGORY_LABELS[primaryCategory] || primaryCategory,
        placeName: place.displayName?.text || CATEGORY_LABELS[primaryCategory] || "Nearby place",
        placeId: id,
        address: place.formattedAddress || "",
        location: [lng, lat],
        rating: Number.isFinite(place.rating) ? place.rating : null,
        reviewCount: Number.isFinite(place.userRatingCount) ? place.userRatingCount : null,
        googleMapsLink: links.openInMapsLink,
        directionsLink: links.directionsLink,
      });
    }
  }

  setCached(nearbyCache, cacheKey, output, 10 * 60 * 1000);
  return output;
};

const ROUTE_MODE_MAP = {
  walking: "WALK",
  bike: "TWO_WHEELER",
  car: "DRIVE",
  public_transport: "TRANSIT",
};

const parseDurationSeconds = (duration) => {
  if (typeof duration !== "string") return null;
  const match = duration.match(/^(\d+(?:\.\d+)?)s$/);
  return match ? Number(match[1]) : null;
};

const computeRoute = async (originCoords, destinationCoords, travelMode = "bike") => {
  if (!Array.isArray(originCoords) || originCoords.length !== 2) return null;
  if (!Array.isArray(destinationCoords) || destinationCoords.length !== 2) return null;
  const [oLng, oLat] = originCoords.map(Number);
  const [dLng, dLat] = destinationCoords.map(Number);
  if (![oLng, oLat, dLng, dLat].every(Number.isFinite)) return null;

  const googleMode = ROUTE_MODE_MAP[travelMode] || "DRIVE";
  const cacheKey = `${oLat.toFixed(3)},${oLng.toFixed(3)}->${dLat.toFixed(3)},${dLng.toFixed(3)}:${googleMode}`;
  const cached = getCached(routeCache, cacheKey);
  if (cached !== undefined) return cached;

  const key = getApiKey();
  const body = {
    origin: { location: { latLng: { latitude: oLat, longitude: oLng } } },
    destination: { location: { latLng: { latitude: dLat, longitude: dLng } } },
    travelMode: googleMode,
    computeAlternativeRoutes: false,
  };
  if (googleMode === "DRIVE" || googleMode === "TWO_WHEELER") {
    body.routingPreference = "TRAFFIC_UNAWARE";
  }

  const data = await requestJson("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    apiLabel: "Routes API",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.duration,routes.distanceMeters",
    },
    body,
  });

  const route = Array.isArray(data.routes) ? data.routes[0] : null;
  const durationSeconds = parseDurationSeconds(route?.duration);
  const distanceMeters = Number(route?.distanceMeters);
  if (!route || durationSeconds === null || !Number.isFinite(distanceMeters)) {
    setCached(routeCache, cacheKey, null, 5 * 60 * 1000);
    return null;
  }

  const result = {
    travelMode,
    googleTravelMode: googleMode,
    distanceKm: Number((distanceMeters / 1000).toFixed(2)),
    durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
    source: "google_routes",
  };
  setCached(routeCache, cacheKey, result, 15 * 60 * 1000);
  return result;
};

module.exports = {
  GoogleMapsError,
  CATEGORY_LABELS,
  isGoogleMapsConfigured,
  placeAutocomplete,
  placeDetails,
  nearbyPlaces,
  computeRoute,
  buildMapsLinks,
};
