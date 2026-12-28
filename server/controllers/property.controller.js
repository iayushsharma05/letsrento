const jwt = require("jsonwebtoken");
const Deal = require("../models/Deal");
const Message = require("../models/Message");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");
const {
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
} = require("../utils/pgInventory");

const publicLocationText = (property) => {
  const locality = property.locality?.trim();
  const city = property.city?.trim();
  if (locality && city && locality.toLowerCase() !== city.toLowerCase()) return `${locality}, ${city}`;
  return locality || city || "Location";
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

const listProperties = async (req, res) => {
  try {
    const { lat, lng, radiusKm, search, city, locality, minRent, maxRent, propertyType, configuration, propertyId } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));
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
    if (propertyId) {
      const safePropertyId = String(propertyId).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.propertyId = new RegExp(`^${safePropertyId}$`, "i");
    }
    if (search) {
      const term = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [{ title: term }, { city: term }, { locality: term }, { address: term }, { pinCode: term }];
    }
    if (minRent || maxRent) query.rent = {};
    if (minRent) query.rent.$gte = Number(minRent);
    if (maxRent) query.rent.$lte = Number(maxRent);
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
    const start = (page - 1) * limit;
    const pageProperties = properties.slice(start, start + limit).map((property) => {
      const safeProperty = property.toObject();
      if (hasLocationFilter) safeProperty.distanceKm = distances.get(property);
      safeProperty.address = publicLocationText(safeProperty);
      delete safeProperty.pinCode;
      return safeProperty;
    });
    res.json({ success: true, properties: pageProperties, hasMore: start + limit < properties.length });
  } catch (error) { res.status(500).json({ success: false, message: "Could not load properties." }); }
};
const getProperty = async (req, res) => {
  const property = await Property.findById(req.params.id).populate("owner", "firstName lastName profilePicture isPhoneVerified");
  if (!property) return res.status(404).json({ success: false, message: "Property not found." });
  if ((tenantId(req) && String(property.owner?._id) === tenantId(req)) || (property.status && property.status !== "approved")) return res.status(404).json({ success: false, message: "Property not found." });
  await Property.updateOne({ _id: property._id }, { $inc: { views: 1 } });
  let ownerCanView = false;
  if (req.auth?.userId) ownerCanView = String(property.owner?._id) === String(req.auth.userId);
  const safeProperty = property.toObject();
  if (!ownerCanView) delete safeProperty.pinCode;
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
    if (propertyFields.propertyType === "PG") {
      try {
        propertyFields.roomCapacities = readRoomCapacities(propertyFields.roomCapacities);
        propertyFields.sharingRates = readSharingRates(propertyFields.sharingRates);
        propertyFields.rent = Math.min(...propertyFields.sharingRates.map((option) => option.rent));
        delete propertyFields.roomOptions;
      } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
      }
    } else {
      delete propertyFields.roomCapacities;
      delete propertyFields.sharingRates;
      delete propertyFields.roomOptions;
    }
    const amenities = req.body.amenities == null ? [] : [].concat(req.body.amenities);
    const property = await Property.create({ ...propertyFields, owner, amenities, images: req.files?.map((file) => file.path) || [], location });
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
    ];
    const updates = {};
    editableFields.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) updates[field] = req.body[field];
    });
    const targetPropertyType = updates.propertyType || property.propertyType;
    if (targetPropertyType === "PG" && Object.prototype.hasOwnProperty.call(req.body, "roomCapacities")) {
      try {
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
        (property.roomCapacities || []).some((option) => option.totalRooms > option.availableRooms)
        || (property.roomOptions || []).some((option) => option.totalRooms > option.availableRooms)
      ) {
        return res.status(409).json({ success: false, message: "A PG with confirmed room bookings cannot be changed to another property type." });
      }
      updates.roomCapacities = [];
      updates.sharingRates = [];
      updates.roomOptions = [];
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "amenities")) {
      updates.amenities = req.body.amenities == null ? [] : [].concat(req.body.amenities);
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

    const numericFields = new Set(["rent", "bedrooms", "bathrooms", "securityDeposit", "maintenanceCharges"]);
    const hasChanges = Object.entries(updates).some(([field, value]) => {
      const currentValue = property.get(field);
      if (field === "availableFrom") {
        const asTimestamp = (date) => date == null || date === "" ? null : new Date(date).getTime();
        return asTimestamp(currentValue) !== asTimestamp(value);
      }
      if (numericFields.has(field)) return Number(currentValue) !== Number(value);
      if (Array.isArray(value)) return JSON.stringify(currentValue || []) !== JSON.stringify(value);
      if (field === "location") return JSON.stringify(currentValue?.toObject?.() || currentValue) !== JSON.stringify(value);
      if (["roomOptions", "roomCapacities", "sharingRates"].includes(field)) return JSON.stringify(currentValue || []) !== JSON.stringify(value || []);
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
    const updatedProperty = await Property.findByIdAndUpdate(
      property._id,
      updatePayload,
      { returnDocument: "after", runValidators: true }
    );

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

const repostProperty = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const user = await User.findById(owner).select("role activeRole");
    const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
    if (!user || activeRole !== "owner") {
      return res.status(403).json({ success: false, message: "Switch to owner mode before reposting a property." });
    }

    const ownedProperty = await Property.findOne({ _id: req.params.id, owner })
      .select("isAvailable propertyType roomCapacities roomOptions");
    if (!ownedProperty) return res.status(404).json({ success: false, message: "Property not found in your listings." });
    if (ownedProperty.isAvailable) return res.status(409).json({ success: false, message: "This property is already available." });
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
        isAvailable: false,
        ...(hasCapacityInventory
          ? { roomCapacities: { $elemMatch: { availableRooms: { $gt: 0 } } } }
          : hasLegacyInventory
            ? { roomOptions: { $elemMatch: { availableRooms: { $gt: 0 } } } }
            : {}),
      },
      { $set: { isAvailable: true }, $unset: { bookingStatus: "" } },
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
        `The owner has reposted ${property.title}. It is available again.`
      );
      if (!allNotified) notificationWarning = "Property reposted, but some interested users could not be notified.";
    } catch (error) {
      console.error("Property repost notification error:", error?.name || "Error");
      notificationWarning = "Property reposted, but interested users could not be notified.";
    }
    return res.json({
      success: true,
      property,
      message: "Property reposted and is available again.",
      notificationWarning,
    });
  } catch (error) {
    console.error("Property repost error:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not repost this property." });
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
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
  repostProperty,
  markPropertyBookedOffline,
  myProperties,
};
