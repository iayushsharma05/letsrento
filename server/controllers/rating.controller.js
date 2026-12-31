const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const PropertyRating = require("../models/PropertyRating");
const { bumpCacheVersion } = require("../services/cache.service");

const isTenantRole = (activeRole) => ["tenant", "buyer"].includes(activeRole);

const hasConfirmedDeal = async (propertyId, userId) => Boolean(
  await Deal.exists({
    property: propertyId,
    renter: userId,
    status: "confirmed",
    ownerAccepted: true,
    renterAccepted: true,
  })
);

const computeSummary = async (propertyId) => {
  const objectId = new mongoose.Types.ObjectId(String(propertyId));
  const rows = await PropertyRating.aggregate([
    { $match: { property: objectId } },
    {
      $group: {
        _id: "$rating",
        count: { $sum: 1 },
      },
    },
  ]);

  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let totalCount = 0;
  let totalScore = 0;
  for (const row of rows) {
    const score = Number(row._id);
    const count = Number(row.count);
    if (score >= 1 && score <= 5 && count > 0) {
      distribution[score] = count;
      totalCount += count;
      totalScore += score * count;
    }
  }
  const average = totalCount > 0 ? Number((totalScore / totalCount).toFixed(1)) : 0;
  return { average, count: totalCount, distribution };
};

const syncPropertyRatingSummary = async (propertyId) => {
  const summary = await computeSummary(propertyId);
  await Property.updateOne(
    { _id: propertyId },
    { $set: { ratingAverage: summary.average, ratingCount: summary.count } }
  );
  await bumpCacheVersion("properties");
  return summary;
};

const formatReview = (doc) => ({
  id: doc._id,
  rating: doc.rating,
  comment: doc.comment || "",
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
  author: {
    name: [doc.tenant?.firstName, doc.tenant?.lastName].filter(Boolean).join(" ").trim() || "Tenant",
    profilePicture: doc.tenant?.profilePicture || "",
    isPhoneVerified: Boolean(doc.tenant?.isPhoneVerified),
  },
});

const getPropertyRatings = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    const property = await Property.findById(id).select("owner status").lean();
    if (!property || (property.status && property.status !== "approved" && String(property.owner) !== String(req.auth?.userId))) {
      return res.status(404).json({ success: false, message: "Property not found." });
    }

    const [summary, reviews, myRatingDoc] = await Promise.all([
      computeSummary(id),
      PropertyRating.find({ property: id })
        .sort({ updatedAt: -1 })
        .limit(20)
        .populate("tenant", "firstName lastName profilePicture isPhoneVerified")
        .lean(),
      req.auth?.userId
        ? PropertyRating.findOne({ property: id, tenant: req.auth.userId }).lean()
        : Promise.resolve(null),
    ]);

    const viewerId = req.auth?.userId ? String(req.auth.userId) : "";
    const isOwner = Boolean(viewerId && viewerId === String(property.owner));
    const isTenantViewer = Boolean(viewerId && !isOwner && isTenantRole(req.auth?.activeRole));
    const confirmedDeal = isTenantViewer ? await hasConfirmedDeal(id, viewerId) : false;
    const canRate = Boolean(isTenantViewer && confirmedDeal);

    return res.json({
      success: true,
      summary,
      canRate,
      requiresConfirmedDeal: Boolean(isTenantViewer && !confirmedDeal),
      isOwner,
      myRating: myRatingDoc ? {
        rating: myRatingDoc.rating,
        comment: myRatingDoc.comment || "",
        updatedAt: myRatingDoc.updatedAt,
      } : null,
      reviews: reviews.map(formatReview),
    });
  } catch (error) {
    console.error("Load property ratings failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load property ratings." });
  }
};

const upsertPropertyRating = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    if (!isTenantRole(req.auth?.activeRole)) {
      return res.status(403).json({ success: false, message: "Only tenant accounts can rate properties." });
    }

    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: "Choose a rating between 1 and 5 homes." });
    }
    const comment = String(req.body.comment || "").trim().slice(0, 400);

    const property = await Property.findById(id).select("owner status").lean();
    if (!property || (property.status && property.status !== "approved")) {
      return res.status(404).json({ success: false, message: "Property not found." });
    }
    if (String(property.owner) === String(req.auth.userId)) {
      return res.status(403).json({ success: false, message: "Owners cannot rate their own property." });
    }
    if (!(await hasConfirmedDeal(id, req.auth.userId))) {
      return res.status(403).json({
        success: false,
        message: "Only tenants with a confirmed deal for this property can submit a rating.",
      });
    }

    const saved = await PropertyRating.findOneAndUpdate(
      { property: id, tenant: req.auth.userId },
      { $set: { rating, comment } },
      { upsert: true, returnDocument: "after", runValidators: true }
    );

    const summary = await syncPropertyRatingSummary(id);
    const reviews = await PropertyRating.find({ property: id })
      .sort({ updatedAt: -1 })
      .limit(20)
      .populate("tenant", "firstName lastName profilePicture isPhoneVerified")
      .lean();

    return res.json({
      success: true,
      message: "Thanks for rating this home!",
      summary,
      myRating: {
        rating: saved.rating,
        comment: saved.comment || "",
        updatedAt: saved.updatedAt,
      },
      reviews: reviews.map(formatReview),
    });
  } catch (error) {
    console.error("Save property rating failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not save your rating." });
  }
};

const deletePropertyRating = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    const deleted = await PropertyRating.findOneAndDelete({ property: id, tenant: req.auth.userId });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "You have not rated this property yet." });
    }
    const summary = await syncPropertyRatingSummary(id);
    const reviews = await PropertyRating.find({ property: id })
      .sort({ updatedAt: -1 })
      .limit(20)
      .populate("tenant", "firstName lastName profilePicture isPhoneVerified")
      .lean();

    return res.json({
      success: true,
      message: "Your rating was removed.",
      summary,
      myRating: null,
      reviews: reviews.map(formatReview),
    });
  } catch (error) {
    console.error("Delete property rating failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not remove your rating." });
  }
};

module.exports = {
  computeSummary,
  getPropertyRatings,
  upsertPropertyRating,
  deletePropertyRating,
};
