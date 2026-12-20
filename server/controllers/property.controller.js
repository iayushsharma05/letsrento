const jwt = require("jsonwebtoken");
const Property = require("../models/Property");
const User = require("../models/User");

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

const listProperties = async (req, res) => {
  try {
    const { lat, lng, search, city, locality, minRent, maxRent, propertyType, configuration, propertyId } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));
    const query = { status: { $in: ["approved", null] } };
    if (city) query.city = new RegExp(String(city).trim(), "i");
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
    let properties;
    properties = await Property.find(query).populate("owner", "firstName lastName").sort({ createdAt: -1 });
    if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      const radians = (value) => (value * Math.PI) / 180;
      const distance = (property) => {
        const coordinates = property.location?.coordinates;
        if (!coordinates || coordinates.length !== 2) return Number.MAX_SAFE_INTEGER;
        const [propertyLng, propertyLat] = coordinates;
        const a = Math.sin(radians(propertyLat - Number(lat)) / 2) ** 2 + Math.cos(radians(Number(lat))) * Math.cos(radians(propertyLat)) * Math.sin(radians(propertyLng - Number(lng)) / 2) ** 2;
        return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      };
      properties.sort((a, b) => distance(a) - distance(b));
    }
    const start = (page - 1) * limit;
    const pageProperties = properties.slice(start, start + limit).map((property) => {
      const safeProperty = property.toObject();
      safeProperty.address = publicLocationText(safeProperty);
      delete safeProperty.pinCode;
      return safeProperty;
    });
    res.json({ success: true, properties: pageProperties, hasMore: start + limit < properties.length });
  } catch (error) { res.status(500).json({ success: false, message: "Could not load properties." }); }
};
const getProperty = async (req, res) => {
  const property = await Property.findById(req.params.id).populate("owner", "firstName lastName");
  if (!property) return res.status(404).json({ success: false, message: "Property not found." });
  if (property.status && property.status !== "approved") return res.status(404).json({ success: false, message: "Property not found." });
  await Property.updateOne({ _id: property._id }, { $inc: { views: 1 } });
  let ownerCanView = false;
  if (req.auth?.userId) ownerCanView = String(property.owner._id) === String(req.auth.userId);
  const safeProperty = property.toObject();
  if (!ownerCanView) delete safeProperty.pinCode;
  res.json({ success: true, property: safeProperty });
};
const createProperty = async (req, res) => {
  try {
    const owner = userIdFromRequest(req);
    const user = await User.findById(owner);
    if (!user || !["owner", "seller"].includes(user.activeRole || user.role)) return res.status(403).json({ success: false, message: "Switch to property-owner mode before listing a property." });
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
    const amenities = req.body.amenities == null ? [] : [].concat(req.body.amenities);
    const property = await Property.create({ ...propertyFields, owner, amenities, images: req.files?.map((file) => file.path) || [], location });
    res.status(201).json({ success: true, message: "Property listed successfully.", property });
  } catch (error) {
    if (error.name === "ValidationError") return res.status(400).json({ success: false, message: "Please complete all property details." });
    console.error("Property creation error:", error);
    return res.status(500).json({ success: false, message: "Could not list property. Please try again." });
  }
};
const myProperties = async (req, res) => {
  try { const properties = await Property.find({ owner: userIdFromRequest(req) }).sort({ createdAt: -1 }); res.json({ success: true, properties }); }
  catch (error) { res.status(401).json({ success: false, message: "Authentication is required." }); }
};
module.exports = { listProperties, getProperty, createProperty, myProperties };
