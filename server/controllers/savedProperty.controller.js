const mongoose = require("mongoose");
const Property = require("../models/Property");
const SavedProperty = require("../models/SavedProperty");
const { sanitizePublicLocation, publicLocationText } = require("./property.controller");
const { physicalInventorySummary, roomTypeSummary } = require("../utils/pgRoomInventory");
const { bumpCacheVersion } = require("../services/cache.service");

const isTenantRole = (activeRole) => ["tenant", "buyer"].includes(activeRole);

const getSavedIds = async (req, res) => {
  try {
    if (!isTenantRole(req.auth?.activeRole)) {
      return res.json({ success: true, savedIds: [] });
    }
    const docs = await SavedProperty.find({ tenant: req.auth.userId }).select("property").lean();
    return res.json({
      success: true,
      savedIds: docs.map((doc) => String(doc.property)),
    });
  } catch (error) {
    console.error("Load saved property IDs failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load liked properties." });
  }
};

const listSavedProperties = async (req, res) => {
  try {
    if (!isTenantRole(req.auth?.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to tenant mode to view your liked properties." });
    }
    const docs = await SavedProperty.find({ tenant: req.auth.userId })
      .sort({ createdAt: -1 })
      .populate({
        path: "property",
        populate: { path: "owner", select: "firstName lastName profilePicture isPhoneVerified" },
      })
      .lean();

    const properties = docs
      .filter((doc) => doc.property && (!doc.property.status || doc.property.status === "approved"))
      .map((doc) => {
        const safe = { ...doc.property };
        if (safe.propertyType === "PG" && safe.physicalRooms?.length) {
          safe.pgAvailability = physicalInventorySummary(safe.physicalRooms);
        }
        if (safe.roomTypes?.length) {
          safe.roomTypes = roomTypeSummary(safe.roomTypes, safe.physicalRooms || []);
          delete safe.physicalRooms;
        }
        safe.address = publicLocationText(safe);
        delete safe.pinCode;
        sanitizePublicLocation(safe);
        return {
          ...safe,
          savedAt: doc.createdAt,
        };
      });

    return res.json({
      success: true,
      properties,
      savedIds: properties.map((p) => String(p._id)),
    });
  } catch (error) {
    console.error("List saved properties failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load liked properties." });
  }
};

const toggleSavedProperty = async (req, res) => {
  try {
    if (!isTenantRole(req.auth?.activeRole)) {
      return res.status(403).json({ success: false, message: "Only tenant accounts can save liked properties." });
    }
    const propertyId = req.params.id;
    if (!mongoose.isValidObjectId(propertyId)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }

    const property = await Property.findById(propertyId).select("owner status savedCount").lean();
    if (!property || (property.status && property.status !== "approved")) {
      return res.status(404).json({ success: false, message: "Property not found." });
    }
    if (String(property.owner) === String(req.auth.userId)) {
      return res.status(403).json({ success: false, message: "Owners cannot like their own property." });
    }

    const existing = await SavedProperty.findOneAndDelete({
      tenant: req.auth.userId,
      property: propertyId,
    });

    let liked = false;
    if (existing) {
      liked = false;
    } else {
      try {
        await SavedProperty.create({ tenant: req.auth.userId, property: propertyId });
        liked = true;
      } catch (error) {
        if (error.code === 11000) {
          liked = true;
        } else {
          throw error;
        }
      }
    }

    const savedCount = await SavedProperty.countDocuments({ property: propertyId });
    await Property.updateOne({ _id: propertyId }, { $set: { savedCount } });
    await bumpCacheVersion("properties");

    return res.json({
      success: true,
      liked,
      savedCount,
      propertyId: String(propertyId),
      message: liked ? "Added to your Liked list." : "Removed from your Liked list.",
    });
  } catch (error) {
    console.error("Toggle saved property failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not update liked properties." });
  }
};

module.exports = {
  getSavedIds,
  listSavedProperties,
  toggleSavedProperty,
};
