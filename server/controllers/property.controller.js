const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Deal = require("../models/Deal");
const Message = require("../models/Message");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");
const { cacheGet, cacheSet, getCacheVersion, bumpCacheVersion } = require("../services/cache.service");
const {
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
} = require("../utils/pgInventory");
const {
  parseRoomTypes,
  parseDynamicRoomTypes,
  createUnassignedPhysicalRooms,
  syncDynamicPhysicalRooms,
  syncPhysicalRooms,
  roomTypeSummary,
  physicalInventorySummary,
  activeBookingCount,
  availableBedSlots,
  createOfflineBookingId,
} = require("../utils/pgRoomInventory");

const publicLocationText = (property) => {
  const locality = property.locality?.trim();
  const city = property.city?.trim();
  if (locality && city && locality.toLowerCase() !== city.toLowerCase()) return `${locality}, ${city}`;
  return locality || city || "Location";
};

const sanitizePublicLocation = (property) => {
  const sharing = property.locationSharing || "approximate";
  if (sharing === "hidden") {
    delete property.location;
    property.address = publicLocationText(property);
    delete property.formattedAddress;
    delete property.googlePlaceId;
  } else if (sharing === "approximate" && Array.isArray(property.location?.coordinates)) {
    const [longitude, latitude] = property.location.coordinates;
    if (Number.isFinite(longitude) && Number.isFinite(latitude)) {
      property.location = {
        type: "Point",
        coordinates: [Number(longitude.toFixed(2)), Number(latitude.toFixed(2))],
      };
    }
    property.address = publicLocationText(property);
    delete property.formattedAddress;
    delete property.googlePlaceId;
  }
  return property;
};

const clonePhysicalRooms = (rooms = []) => rooms.map((room) => {
  const value = typeof room.toObject === "function" ? room.toObject() : room;
  return {
    ...value,
    blockedBeds: [...(value.blockedBeds || [])],
    bookings: (value.bookings || []).map((booking) => (
      typeof booking.toObject === "function" ? booking.toObject() : { ...booking }
    )),
  };
});

const replacePhysicalRooms = (property, rooms, session) => {
  const revision = Number(property.inventoryRevision || 0);
  const summary = physicalInventorySummary(rooms);
  const available = summary.availableRooms > 0;
  const filter = {
    _id: property._id,
    owner: property.owner,
    ...(revision === 0
      ? { $or: [{ inventoryRevision: 0 }, { inventoryRevision: { $exists: false } }] }
      : { inventoryRevision: revision }),
  };
  const update = {
    $set: {
      physicalRooms: rooms,
      isAvailable: available,
      inventoryRevision: revision + 1,
      ...(!available ? { bookingStatus: "booked" } : {}),
    },
    ...(available ? { $unset: { bookingStatus: "" } } : {}),
  };
  return Property.updateOne(filter, update, session ? { session } : {});
};

const userIdFromRequest = (req) => {
  if (req.auth?.userId) return req.auth.userId;
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) throw new Error("Unauthorized");
  if (!process.env.JWT_SECRET) throw new Error("Server authentication is not configured.");
  return jwt.verify(token, process.env.JWT_SECRET).userId;
};

const notifyInterestedRenters = async (property, owner, type, text, additionalRecipients = []) => {
  const [senders, recipients, renters] = await Promise.all([
    Message.distinct("sender", { property: property._id, sender: { $ne: owner } }),
    Message.distinct("recipient", { property: property._id, recipient: { $ne: owner } }),
    Deal.distinct("renter", { property: property._id, status: { $in: ["pending", "accepted", "confirmed"] } }),
  ]);
  const interestedUsers = [...new Set([...senders, ...recipients, ...renters, ...additionalRecipients].map(String))]
    .filter((userId) => userId !== String(owner));
  const results = await Promise.all(interestedUsers.map((recipient) => notifyUser({
    recipient,
    actor: owner,
    property: property._id,
    type,
    text,
  })));
  return results.every(Boolean);
};

const tenantId = (req) => ["tenant", "buyer"].includes(req.auth?.activeRole) ? req.auth.userId : null;

const getRoomManagerProperty = async (req, res) => {
  const actorId = req.auth.userId;
  const user = await User.findById(actorId).select("role activeRole");
  const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
  const isAdmin = user?.role === "admin";
  if (!user || (!isAdmin && activeRole !== "owner")) {
    res.status(403).json({ success: false, message: "Switch to owner mode before managing PG rooms." });
    return null;
  }
  const property = await Property.findById(req.params.id);
  if (!property) {
    res.status(404).json({ success: false, message: "Property not found." });
    return null;
  }
  if (!isAdmin && String(property.owner) !== String(actorId)) {
    res.status(403).json({ success: false, message: "Only the property owner can manage these rooms." });
    return null;
  }
  if (property.propertyType !== "PG" || !property.physicalRooms?.length) {
    res.status(409).json({ success: false, message: "Room management is available for PG listings with physical room inventory." });
    return null;
  }
  return property;
};

const addUploadedRoomPhotos = (roomTypes, files = [], typeNames = []) => {
  const names = [].concat(typeNames || []);
  if (files.length !== names.length) {
    throw new Error("Choose a sharing type for every uploaded room photo.");
  }
  const photosByType = new Map();
  files.forEach((file, index) => {
    const sharingType = names[index];
    if (!roomTypes.some((roomType) => roomType.sharingType === sharingType)) {
      throw new Error("Room photos must belong to a configured sharing type.");
    }
    const newPhotos = [...(photosByType.get(sharingType) || []), file.path];
    const existing = roomTypes.find((roomType) => roomType.sharingType === sharingType)?.photos || [];
    if (existing.length + newPhotos.length > 5) {
      throw new Error("A PG sharing type can have no more than five room photos.");
    }
    photosByType.set(sharingType, newPhotos);
  });
  return roomTypes.map((roomType) => ({
    ...roomType,
    photos: [...(roomType.photos || []), ...(photosByType.get(roomType.sharingType) || [])],
  }));
};

const parseAmenities = (value) => {
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(value);
      if (!Array.isArray(parsed)) throw new Error();
      return parsed;
    } catch {
      throw new Error("Enter valid property amenities.");
    }
  }
  return value == null ? [] : [].concat(value);
};

const listProperties = async (req, res) => {
  try {
    const {
      lat, lng, radiusKm, search, city, locality, minRent, maxRent,
      propertyType, configuration, propertyId, sharingType, availableBedsOnly,
      airConditioning, wifi, foodAvailable,
    } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));
    // Only cache pure public browse queries (never tenant-specific excluded-owner views).
    const isPublicBrowse = !tenantId(req);
    let cacheKey = null;
    if (isPublicBrowse) {
      const version = await getCacheVersion("properties");
      const sortedEntries = Object.keys(req.query || {})
        .sort()
        .filter((key) => req.query[key] != null && req.query[key] !== "")
        .map((key) => [key, String(req.query[key]).trim()]);
      cacheKey = `lr:props:v${version}:${JSON.stringify(sortedEntries)}`;
      const cached = await cacheGet(cacheKey);
      if (cached) {
        res.set?.("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
        res.set?.("X-Cache", "HIT");
        return res.json(cached);
      }
    }
    const query = { status: { $in: ["approved", null] } };
    if (tenantId(req)) query.owner = { $ne: tenantId(req) };
    if (city) {
      const safeCity = String(city).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.city = new RegExp(`^${safeCity}$`, "i");
    }
    if (locality) query.locality = new RegExp(String(locality).trim(), "i");
    if (propertyType === "Home") query.propertyType = { $in: ["Home", "Independent House", "Apartment", "Studio Apartment", "Villa"] };
    else if (propertyType) query.propertyType = propertyType;
    if (configuration) query.configuration = configuration;
    if (sharingType && !["single", "double", "triple", "quadruple"].includes(sharingType)) {
      return res.status(400).json({ success: false, message: "Choose a valid PG sharing filter." });
    }
    if (sharingType) {
      query.roomTypes = { $elemMatch: { sharingType } };
    }
    if (propertyId) {
      const safePropertyId = String(propertyId).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.propertyId = new RegExp(`^${safePropertyId}$`, "i");
    }
    if (search) {
      const term = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [{ title: term }, { city: term }, { locality: term }, { address: term }, { pinCode: term }];
    }
    const filterPgRent = propertyType === "PG" || Boolean(sharingType)
      || availableBedsOnly === "true" || Boolean(airConditioning) || Boolean(wifi) || Boolean(foodAvailable);
    if ((minRent || maxRent) && propertyType && propertyType !== "PG") query.rent = {};
    if (query.rent && minRent) query.rent.$gte = Number(minRent);
    if (query.rent && maxRent) query.rent.$lte = Number(maxRent);
    let properties = await Property.find(query).populate("owner", "firstName lastName profilePicture isPhoneVerified").sort({ createdAt: -1 });
    const distances = new Map();
    const hasLocationFilter = lat != null || lng != null;
    if (hasLocationFilter) {
      const latitude = Number(lat);
      const longitude = Number(lng);
      if (
        lat == null || lng == null || String(lat).trim() === "" || String(lng).trim() === ""
        || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
      ) {
        return res.status(400).json({ success: false, message: "Enter valid nearby-search coordinates." });
      }
      const requestedRadius = Number(radiusKm);
      const maxDistanceKm = Number.isFinite(requestedRadius) && requestedRadius > 0
        ? Math.min(requestedRadius, 100)
        : 25;
      const radians = (value) => (value * Math.PI) / 180;
      const distance = (property) => {
        const coordinates = property.location?.coordinates;
        if (!coordinates || coordinates.length !== 2) return Number.MAX_SAFE_INTEGER;
        const [propertyLng, propertyLat] = coordinates;
        if (!Number.isFinite(propertyLng) || Math.abs(propertyLng) > 180 ||
            !Number.isFinite(propertyLat) || Math.abs(propertyLat) > 90) return Infinity;
        const a = Math.sin(radians(propertyLat - latitude) / 2) ** 2 + Math.cos(radians(latitude)) * Math.cos(radians(propertyLat)) * Math.sin(radians(propertyLng - longitude) / 2) ** 2;
        const safeA = Math.min(1, Math.max(0, a));
        return 6371 * 2 * Math.atan2(Math.sqrt(safeA), Math.sqrt(1 - safeA));
      };
      properties = properties.filter((property) => {
        const km = distance(property);
        if (km > maxDistanceKm) return false;
        distances.set(property, km);
        return true;
      }).sort((a, b) => distances.get(a) - distances.get(b));
    }
    if (filterPgRent) {
      properties = properties.filter((property) => {
        const summaries = roomTypeSummary(property.roomTypes || [], property.physicalRooms || []);
        return summaries.some((type) =>
          (!sharingType || type.sharingType === sharingType)
          && (!minRent || type.rent >= Number(minRent))
          && (!maxRent || type.rent <= Number(maxRent))
          && (airConditioning !== "true" || type.airConditioning || (property.pgInventoryMode === "dynamic" && property.amenities?.includes("Air conditioning")))
          && (wifi !== "true" || type.wifi || (property.pgInventoryMode === "dynamic" && property.amenities?.includes("Wi-Fi")))
          && (foodAvailable !== "true" || type.foodAvailable || (property.pgInventoryMode === "dynamic" && property.amenities?.includes("Food available")))
          && (availableBedsOnly !== "true" || type.availableBeds > 0));
      });
    }
    if ((minRent || maxRent) && !query.rent) {
      properties = properties.filter((property) => {
        const prices = property.propertyType === "PG"
          ? property.roomTypes?.length
            ? property.roomTypes.map((option) => option.rent)
            : (property.sharingRates || []).map((option) => option.rent)
          : [property.rent];
        return prices.some((price) =>
          (!minRent || Number(price) >= Number(minRent))
          && (!maxRent || Number(price) <= Number(maxRent)));
      });
    }
    const start = (page - 1) * limit;
    const pageProperties = properties.slice(start, start + limit).map((property) => {
      const safeProperty = property.toObject();
      if (hasLocationFilter) safeProperty.distanceKm = distances.get(property);
      if (safeProperty.propertyType === "PG" && safeProperty.physicalRooms?.length) {
        safeProperty.pgAvailability = physicalInventorySummary(safeProperty.physicalRooms);
      }
      if (safeProperty.roomTypes?.length) {
        safeProperty.roomTypes = roomTypeSummary(safeProperty.roomTypes, safeProperty.physicalRooms || []);
        delete safeProperty.physicalRooms;
      }
      safeProperty.address = publicLocationText(safeProperty);
      delete safeProperty.pinCode;
      sanitizePublicLocation(safeProperty);
      return safeProperty;
    });
    const responsePayload = { success: true, properties: pageProperties, hasMore: start + limit < properties.length };
    if (cacheKey) {
      await cacheSet(cacheKey, responsePayload, 60);
      res.set?.("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
      res.set?.("X-Cache", "MISS");
    }
    res.json(responsePayload);
  } catch (error) { res.status(500).json({ success: false, message: "Could not load properties." }); }
};
const getProperty = async (req, res) => {
  const property = await Property.findById(req.params.id).populate("owner", "firstName lastName profilePicture isPhoneVerified");
  if (!property) return res.status(404).json({ success: false, message: "Property not found." });
  const isChatRefresh = req.query?.view === "chat";
  const ownerCanView = Boolean(req.auth?.userId && String(property.owner?._id) === String(req.auth.userId));
  const blockedSelfTenantView = !isChatRefresh && tenantId(req) && ownerCanView;
  const blockedNonApproved = property.status && property.status !== "approved" && !(isChatRefresh && ownerCanView);
  if (blockedSelfTenantView || blockedNonApproved) {
    return res.status(404).json({ success: false, message: "Property not found." });
  }
  if (!isChatRefresh && !ownerCanView) {
    await Property.updateOne({ _id: property._id }, { $inc: { views: 1 } });
  }
  const safeProperty = property.toObject();
  if (safeProperty.propertyType === "PG" && safeProperty.physicalRooms?.length) {
    safeProperty.pgAvailability = physicalInventorySummary(safeProperty.physicalRooms);
  }
  if ((!ownerCanView || isChatRefresh) && safeProperty.roomTypes?.length) {
    safeProperty.roomTypes = roomTypeSummary(safeProperty.roomTypes, safeProperty.physicalRooms || []);
  }
  if (!ownerCanView && safeProperty.physicalRooms) {
    delete safeProperty.physicalRooms;
  }
  if (!ownerCanView) delete safeProperty.pinCode;
  if (!ownerCanView) sanitizePublicLocation(safeProperty);
  res.json({ success: true, property: safeProperty });
};
const createProperty = async (req, res) => {
  try {
    const owner = userIdFromRequest(req);
    const user = await User.findById(owner);
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") return res.status(403).json({ success: false, message: "Switch to owner mode before listing a property." });
    const latitudeInput = req.body.latitude == null ? "" : String(req.body.latitude).trim();
    const longitudeInput = req.body.longitude == null ? "" : String(req.body.longitude).trim();
    const hasCoordinates = Boolean(latitudeInput || longitudeInput);
    const latitude = Number(latitudeInput);
    const longitude = Number(longitudeInput);
    const coordinatesValid = hasCoordinates
      && latitudeInput !== ""
      && longitudeInput !== ""
      && Number.isFinite(latitude)
      && Number.isFinite(longitude)
      && latitude >= -90
      && latitude <= 90
      && longitude >= -180
      && longitude <= 180;
    if (hasCoordinates && !coordinatesValid) {
      return res.status(400).json({ success: false, message: "Enter valid map coordinates or leave both coordinates blank." });
    }
    const location = coordinatesValid ? { type: "Point", coordinates: [longitude, latitude] } : undefined;
    const propertyFields = { ...req.body };
    delete propertyFields.propertyId;
    if (propertyFields.locationSharing && !["exact", "approximate", "hidden"].includes(propertyFields.locationSharing)) {
      return res.status(400).json({ success: false, message: "Choose a valid property location sharing setting." });
    }
    if (propertyFields.formattedAddress != null) propertyFields.formattedAddress = String(propertyFields.formattedAddress).trim().slice(0, 1000);
    if (propertyFields.googlePlaceId != null) propertyFields.googlePlaceId = String(propertyFields.googlePlaceId).trim().slice(0, 255);
    if (propertyFields.propertyType === "PG") {
      try {
        if (propertyFields.pgTotalRooms != null) {
          propertyFields.pgTotalRooms = Number(propertyFields.pgTotalRooms);
          propertyFields.roomTypes = parseDynamicRoomTypes(propertyFields.roomTypes);
          propertyFields.physicalRooms = createUnassignedPhysicalRooms(propertyFields.pgTotalRooms);
          propertyFields.pgInventoryMode = "dynamic";
          propertyFields.sharingRates = propertyFields.roomTypes.map((option) => ({
            sharing: option.sharingType,
            rent: option.rent,
          }));
          propertyFields.roomCapacities = [];
          propertyFields.roomOptions = [];
          propertyFields.rent = Math.min(...propertyFields.roomTypes.map((option) => option.rent));
        } else if (propertyFields.roomTypes != null) {
          propertyFields.roomTypes = parseRoomTypes(propertyFields.roomTypes);
          propertyFields.roomTypes = addUploadedRoomPhotos(
            propertyFields.roomTypes,
            req.files?.roomPhotos || [],
            req.body.roomPhotoSharingTypes
          );
          propertyFields.physicalRooms = syncPhysicalRooms(propertyFields.roomTypes);
          propertyFields.sharingRates = propertyFields.roomTypes.map((option) => ({
            sharing: option.sharingType,
            rent: option.rent,
          }));
          propertyFields.roomCapacities = [];
          propertyFields.roomOptions = [];
          propertyFields.rent = Math.min(...propertyFields.roomTypes.map((option) => option.rent));
        } else {
          delete propertyFields.roomTypes;
          delete propertyFields.physicalRooms;
          propertyFields.roomCapacities = readRoomCapacities(propertyFields.roomCapacities);
          propertyFields.sharingRates = readSharingRates(propertyFields.sharingRates);
          propertyFields.rent = Math.min(...propertyFields.sharingRates.map((option) => option.rent));
          delete propertyFields.roomOptions;
        }
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    } else {
      delete propertyFields.roomCapacities;
      delete propertyFields.sharingRates;
      delete propertyFields.roomOptions;
      delete propertyFields.roomTypes;
      delete propertyFields.physicalRooms;
    }
    let amenities;
    try {
      amenities = parseAmenities(req.body.amenities);
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message });
    }
    const property = await Property.create({ ...propertyFields, owner, amenities, images: req.files?.images?.map((file) => file.path) || [], location });
    await bumpCacheVersion("properties");
    res.status(201).json({ success: true, message: "Property listed successfully.", property });
  } catch (error) {
    if (error.name === "ValidationError") {
      console.error("Property validation error:", error);
      const details = Object.values(error.errors || {}).map(({ path, message }) => `${path}: ${message}`);
      return res.status(400).json({ success: false, message: details.length ? `Please check ${details.join("; ")}.` : "Please complete all property details." });
    }
    console.error("Property creation error:", error);
    return res.status(500).json({ success: false, message: "Could not list property. Please try again." });
  }
};

const updateProperty = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const user = await User.findById(owner).select("role activeRole");
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") return res.status(403).json({ success: false, message: "Switch to owner mode before editing a property." });
    const property = await Property.findOne({ _id: req.params.id, owner });
    if (!property) return res.status(404).json({ success: false, message: "Property not found in your listings." });

    const editableFields = [
      "title", "propertyType", "configuration", "city", "address", "rent",
      "bedrooms", "bathrooms", "description", "securityDeposit", "availableFrom",
      "locality", "pinCode", "furnishing", "maintenanceCharges",
      "formattedAddress", "googlePlaceId", "locationSharing",
    ];
    const updates = {};
    let changesPgInventory = false;
    editableFields.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates[field] = field === "availableFrom" && !req.body[field] ? null : req.body[field];
      }
    });
    if (updates.locationSharing && !["exact", "approximate", "hidden"].includes(updates.locationSharing)) {
      return res.status(400).json({ success: false, message: "Choose a valid property location sharing setting." });
    }
    const targetPropertyType = updates.propertyType || property.propertyType;
    if (targetPropertyType === "PG" && Object.prototype.hasOwnProperty.call(req.body, "pgTotalRooms")) {
      try {
        changesPgInventory = true;
        const totalRooms = Number(req.body.pgTotalRooms);
        const nextRoomTypes = parseDynamicRoomTypes(req.body.roomTypes);
        const currentRooms = property.physicalRooms.map((room) => room.toObject());
        if (!currentRooms.length && (
          property.roomOptions.some((room) => room.totalRooms > room.availableRooms)
          || property.roomCapacities.some((room) => room.totalRooms > room.availableRooms)
          || await Deal.exists({ property: property._id, status: { $in: ["pending", "accepted", "confirmed"] } })
        )) {
          return res.status(409).json({ success: false, message: "Resolve existing offers or bookings on this PG before changing its inventory model." });
        }
        updates.roomTypes = nextRoomTypes;
        updates.physicalRooms = syncDynamicPhysicalRooms(totalRooms, currentRooms);
        updates.pgTotalRooms = totalRooms;
        updates.pgInventoryMode = "dynamic";
        updates.sharingRates = nextRoomTypes.map((option) => ({ sharing: option.sharingType, rent: option.rent }));
        updates.roomCapacities = [];
        updates.roomOptions = [];
        updates.rent = Math.min(...nextRoomTypes.map((option) => option.rent));
        const availableRooms = updates.physicalRooms.filter((room) => !room.manualBlocked && (
          !room.sharingType
          || Math.max(0, room.capacity - activeBookingCount(room) - (room.blockedBeds || []).length) > 0
        )).length;
        updates.isAvailable = availableRooms > 0;
        updates.bookingStatus = availableRooms > 0 ? undefined : "booked";
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    } else if (targetPropertyType === "PG" && Object.prototype.hasOwnProperty.call(req.body, "roomTypes")) {
      try {
        changesPgInventory = true;
        const nextRoomTypes = parseRoomTypes(req.body.roomTypes);
        const roomTypesWithPhotos = addUploadedRoomPhotos(
          nextRoomTypes,
          req.files?.roomPhotos || [],
          req.body.roomPhotoSharingTypes
        );
        const currentRooms = property.physicalRooms.map((room) => room.toObject());
        if (!currentRooms.length && (
          property.roomOptions.some((room) => room.totalRooms > room.availableRooms)
          || property.roomCapacities.some((room) => room.totalRooms > room.availableRooms)
          || await Deal.exists({ property: property._id, status: { $in: ["pending", "accepted", "confirmed"] } })
        )) {
          return res.status(409).json({ success: false, message: "Resolve existing offers or bookings on this PG before changing its inventory model." });
        }
        updates.roomTypes = roomTypesWithPhotos;
        updates.physicalRooms = syncPhysicalRooms(roomTypesWithPhotos, currentRooms);
        updates.sharingRates = roomTypesWithPhotos.map((option) => ({ sharing: option.sharingType, rent: option.rent }));
        updates.roomCapacities = [];
        updates.roomOptions = [];
        updates.rent = Math.min(...roomTypesWithPhotos.map((option) => option.rent));
        const availableBeds = updates.physicalRooms.reduce(
          (sum, room) => sum + room.capacity - activeBookingCount(room),
          0
        );
        updates.isAvailable = availableBeds > 0;
        updates.bookingStatus = availableBeds > 0 ? undefined : "booked";
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    } else if (targetPropertyType === "PG" && Object.prototype.hasOwnProperty.call(req.body, "roomCapacities")) {
      try {
        changesPgInventory = true;
        if (!property.roomCapacities?.length && property.roomOptions?.some((option) => option.totalRooms > option.availableRooms)) {
          return res.status(409).json({ success: false, message: "This older PG listing has confirmed bookings. Contact support before changing its inventory." });
        }
        if (!property.roomCapacities?.length && await Deal.exists({
          property: property._id,
          status: { $in: ["pending", "accepted"] },
          roomCapacity: { $exists: false },
        })) {
          return res.status(409).json({ success: false, message: "Resolve existing offers on this older PG listing before changing its inventory." });
        }
        updates.roomCapacities = updateRoomCapacities(req.body.roomCapacities, property.roomCapacities || []);
        updates.sharingRates = readSharingRates(req.body.sharingRates);
        updates.rent = Math.min(...updates.sharingRates.map((option) => option.rent));
        if (property.bookingStatus !== "booked_offline") {
          const roomsAvailable = updates.roomCapacities.reduce((sum, option) => sum + option.availableRooms, 0);
          updates.isAvailable = roomsAvailable > 0;
          if (roomsAvailable > 0) updates.bookingStatus = undefined;
          else updates.bookingStatus = "booked";
        }
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    } else if (property.propertyType === "PG" && targetPropertyType !== "PG") {
      if (
        property.physicalRooms.some((room) => room.bookings.length > 0)
        ||
        (property.roomCapacities || []).some((option) => option.totalRooms > option.availableRooms)
        || (property.roomOptions || []).some((option) => option.totalRooms > option.availableRooms)
      ) {
        return res.status(409).json({ success: false, message: "A PG with confirmed room bookings cannot be changed to another property type." });
      }
      updates.roomCapacities = [];
      updates.sharingRates = [];
      updates.roomOptions = [];
      updates.roomTypes = [];
      updates.physicalRooms = [];
      updates.pgTotalRooms = undefined;
      updates.pgInventoryMode = undefined;
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "amenities")) {
      try {
        updates.amenities = parseAmenities(req.body.amenities);
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    }

    const latitudeInput = req.body.latitude == null ? "" : String(req.body.latitude).trim();
    const longitudeInput = req.body.longitude == null ? "" : String(req.body.longitude).trim();
    if (latitudeInput || longitudeInput) {
      const latitude = Number(latitudeInput);
      const longitude = Number(longitudeInput);
      if (
        !latitudeInput || !longitudeInput
        || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
      ) {
        return res.status(400).json({ success: false, message: "Enter valid map coordinates or leave both coordinates blank." });
      }
      updates.location = { type: "Point", coordinates: [longitude, latitude] };
    }

    const numericFields = new Set(["rent", "bedrooms", "bathrooms", "securityDeposit", "maintenanceCharges", "pgTotalRooms"]);
    const hasChanges = Object.entries(updates).some(([field, value]) => {
      const currentValue = property.get(field);
      if (field === "availableFrom") {
        const asTimestamp = (date) => date == null || date === "" ? null : new Date(date).getTime();
        return asTimestamp(currentValue) !== asTimestamp(value);
      }
      if (numericFields.has(field)) return Number(currentValue) !== Number(value);
      if (Array.isArray(value)) return JSON.stringify(currentValue || []) !== JSON.stringify(value);
      if (field === "location") return JSON.stringify(currentValue?.toObject?.() || currentValue) !== JSON.stringify(value);
      if (["roomOptions", "roomCapacities", "sharingRates", "roomTypes", "physicalRooms"].includes(field)) return JSON.stringify(currentValue || []) !== JSON.stringify(value || []);
      if (field === "pgInventoryMode") return currentValue !== value;
      if (field === "isAvailable" || field === "bookingStatus") return currentValue !== value;
      return String(currentValue ?? "") !== String(value ?? "");
    });
    if (!hasChanges) return res.json({ success: true, property, notifiedCount: 0, noChanges: true });

    const updatePayload = { $set: { ...updates }, $unset: {} };
    if (Object.prototype.hasOwnProperty.call(updates, "bookingStatus") && updates.bookingStatus === undefined) {
      delete updatePayload.$set.bookingStatus;
      updatePayload.$unset.bookingStatus = "";
    }
    if (!Object.keys(updatePayload.$unset).length) delete updatePayload.$unset;
    const updateFilter = { _id: property._id, owner };
    if (changesPgInventory) {
      updateFilter.$expr = {
        $eq: [{ $ifNull: ["$inventoryRevision", 0] }, Number(property.inventoryRevision || 0)],
      };
      updatePayload.$inc = { inventoryRevision: 1 };
    }
    const updatedProperty = await Property.findOneAndUpdate(
      updateFilter,
      updatePayload,
      { returnDocument: "after", runValidators: true }
    );
    if (!updatedProperty) {
      return res.status(409).json({ success: false, message: "PG inventory changed while you were editing it. Refresh and retry your changes." });
    }

    let notificationWarning;
    let notifiedCount = 0;
    try {
      const [senders, recipients] = await Promise.all([
        Message.distinct("sender", { property: property._id, sender: { $ne: owner } }),
        Message.distinct("recipient", { property: property._id, recipient: { $ne: owner } }),
      ]);
      const interestedUsers = [...new Set([...senders, ...recipients].map(String))]
        .filter((userId) => userId !== String(owner));
      const notificationResults = await Promise.all(interestedUsers.map((recipient) => notifyUser({
        recipient,
        actor: owner,
        property: property._id,
        type: "property_updated",
        text: `The owner updated details for ${updatedProperty.title}.`,
      })));
      notifiedCount = notificationResults.filter(Boolean).length;
      if (notificationResults.some((created) => !created)) notificationWarning = "Property updated, but some renters could not be notified.";
    } catch (error) {
      console.error("Property update notification error:", error);
      notificationWarning = "Property updated, but interested renters could not be notified.";
    }

    await bumpCacheVersion("properties");
    return res.json({ success: true, property: updatedProperty, notifiedCount, notificationWarning });
  } catch (error) {
    if (error.name === "ValidationError") {
      const details = Object.values(error.errors || {}).map(({ path, message }) => `${path}: ${message}`);
      return res.status(400).json({ success: false, message: details.length ? `Please check ${details.join("; ")}.` : "Property details are invalid." });
    }
    console.error("Property update error:", error);
    return res.status(500).json({ success: false, message: "Could not update this property." });
  }
};

const archiveProperty = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const user = await User.findById(owner).select("role activeRole");
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") {
      return res.status(403).json({ success: false, message: "Switch to owner mode before archiving a property." });
    }
    const property = await Property.findOneAndUpdate(
      { _id: req.params.id, owner },
      { $set: { status: "archived" } },
      { returnDocument: "after" }
    );
    if (!property) return res.status(404).json({ success: false, message: "Property not found in your listings." });
    await bumpCacheVersion("properties");
    return res.json({
      success: true,
      property,
      message: "Listing archived. Existing chats and deals have been kept.",
    });
  } catch (error) {
    console.error("Property archive failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not archive this property." });
  }
};

const repostProperty = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const user = await User.findById(owner).select("role activeRole");
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") {
      return res.status(403).json({ success: false, message: "Switch to owner mode before reposting a property." });
    }

    const ownedProperty = await Property.findOne({ _id: req.params.id, owner })
      .select("status isAvailable propertyType roomCapacities roomOptions");
    if (!ownedProperty) return res.status(404).json({ success: false, message: "Property not found in your listings." });
    const restoring = ownedProperty.status === "archived";
    if (!restoring && ownedProperty.isAvailable) return res.status(409).json({ success: false, message: "This property is already available." });
    const hasCapacityInventory = ownedProperty.roomCapacities?.length > 0;
    const hasLegacyInventory = !hasCapacityInventory && ownedProperty.propertyType === "PG";
    if (
      (hasCapacityInventory && !ownedProperty.roomCapacities.some((room) => room.availableRooms > 0))
      || (hasLegacyInventory && !(ownedProperty.roomOptions || []).some((option) => option.availableRooms > 0))
    ) {
      return res.status(409).json({ success: false, message: "Add available PG rooms in Edit listing before reposting." });
    }

    const property = await Property.findOneAndUpdate(
      {
        _id: req.params.id,
        owner,
        ...(restoring ? { status: "archived" } : { isAvailable: false }),
        ...(hasCapacityInventory
          ? { roomCapacities: { $elemMatch: { availableRooms: { $gt: 0 } } } }
          : hasLegacyInventory
            ? { roomOptions: { $elemMatch: { availableRooms: { $gt: 0 } } } }
            : {}),
      },
      restoring
        ? { $set: { status: "approved" } }
        : { $set: { isAvailable: true, status: "approved" }, $unset: { bookingStatus: "" } },
      { returnDocument: "after" }
    );
    if (!property) {
      return res.status(409).json({ success: false, message: "This property changed while you were reposting it. Refresh and try again." });
    }

    let notificationWarning;
    try {
      const allNotified = await notifyInterestedRenters(
        property,
        owner,
        "property_relisted",
        restoring
          ? `The owner has restored ${property.title}.`
          : `The owner has reposted ${property.title}. It is available again.`
      );
      if (!allNotified) notificationWarning = "Property reposted, but some interested users could not be notified.";
    } catch (error) {
      console.error("Property repost notification error:", error?.name || "Error");
      notificationWarning = "Property reposted, but interested users could not be notified.";
    }
    await bumpCacheVersion("properties");
    return res.json({
      success: true,
      property,
      message: restoring ? "Listing restored." : "Property reposted and is available again.",
      notificationWarning,
    });
  } catch (error) {
    console.error("Property repost error:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not repost this property." });
  }
};

const addOfflinePgBooking = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    if (property.propertyType !== "PG" || !property.roomTypes?.length) {
      return res.status(409).json({ success: false, message: "Offline bed bookings are available for PG listings with physical room inventory." });
    }

    const sharingType = req.body.sharingType;
    const roomType = property.roomTypes.find((option) => option.sharingType === sharingType);
    if (!roomType) return res.status(400).json({ success: false, message: "Choose a sharing type configured for this PG." });
    const candidates = availableBedSlots(property, sharingType).filter((slot) =>
      (!req.body.roomNumber || slot.roomNumber === String(req.body.roomNumber))
      && (!req.body.bedNumber || slot.bedNumber === Number(req.body.bedNumber)));
    if (!candidates.length) return res.status(409).json({ success: false, message: "No available bed remains for that sharing type." });

    const bookingId = createOfflineBookingId();
    let bookedRoomNumber = "";
    let bookedBedNumber = 0;
    const updatedRooms = clonePhysicalRooms(property.physicalRooms);
    for (const slot of candidates) {
      const room = updatedRooms.find((option) => option.roomNumber === slot.roomNumber);
      if (!room || room.manualBlocked) continue;
      const occupied = room.bookings.some((booking) => booking.status === "active" && Number(booking.bedNumber) === slot.bedNumber);
      const blocked = (room.blockedBeds || []).some((bed) => Number(bed) === slot.bedNumber);
      if (occupied || blocked || (room.sharingType && room.sharingType !== sharingType)) continue;
      if (!room.sharingType) {
        room.roomTypeId = sharingType;
        room.sharingType = sharingType;
        room.capacity = roomType.capacity;
      }
      const now = new Date();
      room.bookings.push({
        bookingId,
        source: "OFFLINE",
        status: "active",
        bedNumber: slot.bedNumber,
        deal: null,
        renter: null,
        occupantName: String(req.body.occupantName || "").trim(),
        createdAt: now,
        confirmedAt: now,
      });
      const reservation = await replacePhysicalRooms(property, updatedRooms);
      if (reservation.modifiedCount === 1) {
        bookedRoomNumber = slot.roomNumber;
        bookedBedNumber = slot.bedNumber;
        break;
      }
      return res.status(409).json({ success: false, message: "Room availability changed. Refresh the inventory and try again." });
    }
    if (!bookedRoomNumber) {
      return res.status(409).json({ success: false, message: "That bed was just taken. Refresh the inventory and try again." });
    }

    const updatedProperty = await Property.findOne({ _id: property._id, owner: property.owner }).lean();
    const room = updatedProperty.physicalRooms.find((option) => option.roomNumber === bookedRoomNumber);
    const booking = room.bookings.find((option) => option.bookingId === bookingId);
    return res.status(201).json({
      success: true,
      booking: {
        bookingId,
        roomNumber: bookedRoomNumber,
        bedNumber: booking.bedNumber || bookedBedNumber,
        sharingType,
        capacity: room.capacity,
        source: "OFFLINE",
        status: "active",
        occupantName: booking.occupantName,
        createdAt: booking.createdAt,
      },
      property: updatedProperty,
      message: `Offline booking added to room ${bookedRoomNumber}, bed ${booking.bedNumber}.`,
    });
  } catch (error) {
    console.error("Offline PG booking failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not add the offline PG booking." });
  }
};

const getPgRoomInventory = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    return res.json({ success: true, property: property.toObject() });
  } catch (error) {
    console.error("PG room inventory load failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not load this PG's room inventory." });
  }
};

const cancelOfflinePgBooking = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    const updatedRooms = clonePhysicalRooms(property.physicalRooms);
    const room = updatedRooms.find((option) => option.bookings.some((booking) =>
      booking.bookingId === String(req.params.bookingId)
      && booking.source === "OFFLINE"
      && booking.status === "active"
    ));
    const booking = room?.bookings.find((option) =>
      option.bookingId === String(req.params.bookingId)
      && option.source === "OFFLINE"
      && option.status === "active"
    );
    if (!room || !booking) {
      return res.status(409).json({ success: false, message: "That offline booking is already cancelled or no longer exists." });
    }
    booking.status = "cancelled";
    booking.cancelledAt = new Date();
    if (
      property.pgInventoryMode === "dynamic"
      && !room.manualBlocked
      && !(room.blockedBeds || []).length
      && !room.bookings.some((option) => option.status === "active")
    ) {
      room.roomTypeId = null;
      room.sharingType = null;
      room.capacity = 0;
    }
    const result = await replacePhysicalRooms(property, updatedRooms);
    if (result.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "That offline booking is already cancelled or no longer exists." });
    }
    const updatedProperty = await Property.findOne({ _id: property._id, owner: property.owner }).lean();
    return res.json({
      success: true,
      property: updatedProperty,
      message: "Offline booking cancelled and the bed is available again.",
    });
  } catch (error) {
    console.error("Offline PG booking cancellation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not cancel the offline PG booking." });
  }
};

const setPgRoomBlocked = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    if (typeof req.body.blocked !== "boolean") {
      return res.status(400).json({ success: false, message: "Choose whether to block or reopen this room." });
    }
    const roomNumber = String(req.params.roomNumber);
    const room = property.physicalRooms.find((item) => item.roomNumber === roomNumber);
    if (!room) return res.status(404).json({ success: false, message: "Room not found." });
    if (room.manualBlocked === req.body.blocked) {
      return res.status(409).json({ success: false, message: req.body.blocked ? "This room is already blocked." : "This room is already open." });
    }
    const updatedRooms = clonePhysicalRooms(property.physicalRooms);
    const updatedRoom = updatedRooms.find((item) => item.roomNumber === roomNumber);
    updatedRoom.manualBlocked = req.body.blocked;
    if (
      !req.body.blocked
      && property.pgInventoryMode === "dynamic"
      && !updatedRoom.bookings.some((booking) => booking.status === "active")
      && !(updatedRoom.blockedBeds || []).length
    ) {
      updatedRoom.roomTypeId = null;
      updatedRoom.sharingType = null;
      updatedRoom.capacity = 0;
    }
    const result = await replacePhysicalRooms(property, updatedRooms);
    if (result.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "Room availability changed. Refresh and try again." });
    }
    const updatedProperty = await Property.findById(property._id).lean();
    return res.json({
      success: true,
      property: updatedProperty,
      message: req.body.blocked ? `Room ${roomNumber} is blocked from new bookings.` : `Room ${roomNumber} is open for bookings again.`,
    });
  } catch (error) {
    console.error("PG room availability update failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not update this room's availability." });
  }
};

const renamePgRoom = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    const oldRoomNumber = typeof req.body?.roomNumber === "string" ? req.body.roomNumber : "";
    const newRoomNumber = typeof req.body?.newRoomNumber === "string"
      ? req.body.newRoomNumber.trim()
      : "";
    if (!newRoomNumber || newRoomNumber.length > 30) {
      return res.status(400).json({ success: false, message: "Enter a room number between 1 and 30 characters." });
    }
    const room = property.physicalRooms.find((item) => item.roomNumber === oldRoomNumber);
    if (!room) return res.status(404).json({ success: false, message: "Room not found." });
    if (property.physicalRooms.some((item) =>
      item !== room && item.roomNumber.trim().toLowerCase() === newRoomNumber.toLowerCase())) {
      return res.status(409).json({ success: false, message: "That room number is already in use for this property." });
    }
    if (room.roomNumber === newRoomNumber) {
      return res.json({ success: true, property: property.toObject(), message: "Room number is unchanged." });
    }

    const updatedRooms = clonePhysicalRooms(property.physicalRooms);
    updatedRooms.find((item) => item.roomNumber === oldRoomNumber).roomNumber = newRoomNumber;
    const session = await mongoose.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        result = await replacePhysicalRooms(property, updatedRooms, session);
        if (result.modifiedCount !== 1) return;
        await Deal.updateMany(
          { property: property._id, roomNumber: oldRoomNumber, status: "confirmed" },
          { $set: { roomNumber: newRoomNumber } },
          { session }
        );
      });
    } finally {
      await session.endSession();
    }
    if (result.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "Room inventory changed. Refresh and try renaming it again." });
    }
    const updatedProperty = await Property.findById(property._id).lean();
    return res.json({
      success: true,
      property: updatedProperty,
      message: `Room ${oldRoomNumber} renamed to ${newRoomNumber}.`,
    });
  } catch (error) {
    console.error("PG room rename failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not rename this room." });
  }
};

const setPgBedBlocked = async (req, res) => {
  try {
    const property = await getRoomManagerProperty(req, res);
    if (!property) return;
    if (typeof req.body.blocked !== "boolean") {
      return res.status(400).json({ success: false, message: "Choose whether to block or reopen this bed." });
    }
    const roomNumber = String(req.params.roomNumber);
    const bedNumber = Number(req.params.bedNumber);
    const room = property.physicalRooms.find((item) => item.roomNumber === roomNumber);
    if (!room) return res.status(404).json({ success: false, message: "Room not found." });
    if (!Number.isInteger(bedNumber) || bedNumber < 1 || bedNumber > room.capacity) {
      return res.status(400).json({ success: false, message: "Choose a bed within this room's capacity." });
    }
    const isBlocked = (room.blockedBeds || []).includes(bedNumber);
    if (isBlocked === req.body.blocked) {
      return res.status(409).json({ success: false, message: req.body.blocked ? "This bed is already blocked." : "This bed is already open." });
    }
    if (req.body.blocked && (
      room.manualBlocked
      || room.bookings.some((booking) => booking.status === "active" && Number(booking.bedNumber) === bedNumber)
    )) {
      return res.status(409).json({ success: false, message: "This bed is occupied or its availability changed. Refresh the room list." });
    }
    const updatedRooms = clonePhysicalRooms(property.physicalRooms);
    const updatedRoom = updatedRooms.find((item) => item.roomNumber === roomNumber);
    updatedRoom.blockedBeds = req.body.blocked
      ? [...new Set([...(updatedRoom.blockedBeds || []), bedNumber])]
      : (updatedRoom.blockedBeds || []).filter((bed) => Number(bed) !== bedNumber);
    if (
      !req.body.blocked
      && property.pgInventoryMode === "dynamic"
      && !updatedRoom.manualBlocked
      && !updatedRoom.bookings.some((booking) => booking.status === "active")
      && !updatedRoom.blockedBeds.length
    ) {
      updatedRoom.roomTypeId = null;
      updatedRoom.sharingType = null;
      updatedRoom.capacity = 0;
    }
    const result = await replacePhysicalRooms(property, updatedRooms);
    if (result.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "This bed is occupied or its availability changed. Refresh the room list." });
    }
    const updatedProperty = await Property.findById(property._id).lean();
    return res.json({
      success: true,
      property: updatedProperty,
      message: req.body.blocked ? `Room ${roomNumber}, bed ${bedNumber} is blocked.` : `Room ${roomNumber}, bed ${bedNumber} is available again.`,
    });
  } catch (error) {
    console.error("PG bed availability update failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not update this bed's availability." });
  }
};

const markPropertyBookedOffline = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const user = await User.findById(owner).select("role activeRole");
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") {
      return res.status(403).json({ success: false, message: "Switch to owner mode before updating a property." });
    }
    const listing = await Property.findOne({ _id: req.params.id, owner }).select("propertyType roomTypes");
    if (!listing) return res.status(404).json({ success: false, message: "Property not found in your listings." });
    if (listing.propertyType === "PG" && listing.roomTypes?.length) {
      return res.status(409).json({ success: false, message: "For a PG, add an offline booking to a specific available bed instead of marking the whole property booked." });
    }

    const property = await Property.findOneAndUpdate(
      { _id: req.params.id, owner, isAvailable: true },
      { $set: { isAvailable: false, bookingStatus: "booked_offline" } },
      { returnDocument: "after" }
    );
    if (!property) {
      const ownedProperty = await Property.findOne({ _id: req.params.id, owner }).select("isAvailable");
      if (!ownedProperty) return res.status(404).json({ success: false, message: "Property not found in your listings." });
      return res.status(409).json({ success: false, message: "This property is already marked unavailable." });
    }

    let notificationWarning;
    try {
      const outstandingRenters = await Deal.distinct("renter", {
        property: property._id,
        status: { $in: ["pending", "accepted"] },
      });
      await Deal.updateMany(
        { property: property._id, status: { $in: ["pending", "accepted"] } },
        { $set: { status: "rejected", ownerAccepted: false, renterAccepted: false } }
      );
      const allNotified = await notifyInterestedRenters(
        property,
        owner,
        "property_booked",
        `${property.title} has been booked offline and is no longer available.`,
        outstandingRenters
      );
      if (!allNotified) notificationWarning = "Property marked booked offline, but some interested users could not be notified.";
    } catch (error) {
      console.error("Offline booking notification error:", error?.name || "Error");
      notificationWarning = "Property marked booked offline, but interested users could not be notified.";
    }
    await bumpCacheVersion("properties");
    return res.json({
      success: true,
      property,
      message: "Property marked booked offline.",
      notificationWarning,
    });
  } catch (error) {
    console.error("Offline booking update failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not mark this property booked offline." });
  }
};

const myProperties = async (req, res) => {
  try { const properties = await Property.find({ owner: userIdFromRequest(req) }).sort({ createdAt: -1 }); res.json({ success: true, properties }); }
  catch (error) { res.status(401).json({ success: false, message: "Authentication is required." }); }
};
module.exports = {
  publicLocationText,
  sanitizePublicLocation,
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
  archiveProperty,
  repostProperty,
  addOfflinePgBooking,
  getPgRoomInventory,
  cancelOfflinePgBooking,
  setPgRoomBlocked,
  renamePgRoom,
  setPgBedBlocked,
  markPropertyBookedOffline,
  myProperties,
};
