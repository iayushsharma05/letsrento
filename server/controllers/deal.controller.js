const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");

const getDeal = async (req, res) => {
  const { userId } = req.auth;
  const property = await Property.findById(req.params.propertyId);
  if (!property) return res.status(404).json({ success: false, message: "Property not found." });

  const isOwner = property.owner.toString() === userId;
  const renter = isOwner ? req.query.renter : userId;
  if (isOwner && !renter) {
    return res.json({ success: true, deal: null });
  }
  const deal = await Deal.findOne({ property: property._id, renter });
  return res.json({ success: true, deal });
};

const listMyOrders = async (req, res) => {
  try {
    const userId = req.auth.userId;
    const dashboard = req.query.view === "dashboard";
    const asOwner = ["owner", "seller"].includes(req.auth.activeRole);
    const renterFilter = { renter: userId };
    const ownerFilter = dashboard && !asOwner ? null : { property: { $in: await Property.distinct("_id", { owner: userId }) } };
    const scope = dashboard ? (asOwner ? ownerFilter : renterFilter) : { $or: [renterFilter, ownerFilter] };
    const deals = await Deal.find({
      status: { $in: dashboard ? ["pending", "accepted", "confirmed"] : ["accepted", "confirmed"] },
      ...scope,
    })
      .populate("renter", "firstName lastName isPhoneVerified")
      .populate({ path: "property", select: "title city owner images", populate: { path: "owner", select: "firstName lastName isPhoneVerified" } })
      .sort({ updatedAt: -1 })
      .lean();

    const orders = deals.filter((deal) => deal.property && deal.renter).map((deal) => {
      const property = deal.property;
      const ownerId = property.owner?._id || property.owner;
      const isOwner = String(ownerId) === String(userId);
      return {
        id: deal._id,
        status: deal.status,
        offerAmount: deal.offerAmount,
        moveInDate: deal.moveInDate,
        updatedAt: deal.updatedAt,
        propertyId: property._id,
        propertyTitle: property.title,
        city: property.city,
        image: property.images?.[0],
        isOwner,
        participant: isOwner ? deal.renter : property.owner,
      };
    });

    return res.json({ success: true, orders });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not load accepted orders." });
  }
};

const getConfirmedContacts = async (req, res) => {
  try {
    const userId = req.auth.userId;
    const property = await Property.findById(req.params.propertyId).select("owner");
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });

    const isOwner = property.owner.toString() === userId;
    const renter = isOwner ? req.query.renter : userId;
    if (isOwner && !mongoose.isValidObjectId(renter)) {
      return res.status(400).json({ success: false, message: "Choose the renter for this deal." });
    }

    const deal = await Deal.findOne({ property: property._id, renter });
    if (!deal) return res.status(404).json({ success: false, message: "Deal not found." });
    if (deal.status !== "confirmed" || !deal.ownerAccepted || !deal.renterAccepted) {
      return res.status(403).json({ success: false, message: "Contact numbers are shared after both parties confirm the deal." });
    }
    if (!isOwner && deal.renter.toString() !== userId) {
      return res.status(403).json({ success: false, message: "You are not a participant in this deal." });
    }

    const counterpartId = isOwner ? deal.renter : property.owner;
    const counterpart = await User.findById(counterpartId).select("firstName lastName phone mobile");
    if (!counterpart) return res.status(404).json({ success: false, message: "The other participant could not be found." });
    const phone = counterpart.mobile || counterpart.phone;
    if (!phone) return res.status(404).json({ success: false, message: "The other participant has no contact number on their account." });

    return res.json({
      success: true,
      contact: {
        name: [counterpart.firstName, counterpart.lastName].filter(Boolean).join(" "),
        phone,
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load confirmed deal contact." });
  }
};

const createOffer = async (req, res) => {
  try {
    const renter = req.auth.userId;
    const property = await Property.findById(req.params.propertyId);
    if (!property || !property.isAvailable) {
      return res.status(400).json({ success: false, message: "This property is no longer available." });
    }
    if (property.owner.toString() === renter) {
      return res.status(403).json({ success: false, message: "Property owners cannot create a renter offer." });
    }

    const offerAmount = Number(req.body.offerAmount);
    if (!Number.isFinite(offerAmount) || offerAmount <= 0) {
      return res.status(400).json({ success: false, message: "Enter a valid offer amount." });
    }
    const moveInDate = req.body.moveInDate ? new Date(req.body.moveInDate) : undefined;
    if (moveInDate && Number.isNaN(moveInDate.getTime())) {
      return res.status(400).json({ success: false, message: "Enter a valid move-in date." });
    }

    const deal = await Deal.findOneAndUpdate(
      { property: property._id, renter },
      {
        $set: {
          offerAmount,
          moveInDate: moveInDate || null,
          offerNote: String(req.body.offerNote || "").trim(),
          offerCreatedBy: renter,
          ownerAccepted: false,
          renterAccepted: false,
          status: "pending",
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );
    const notificationCreated = await notifyUser({
      recipient: property.owner,
      actor: renter,
      property: property._id,
      type: "offer_received",
      text: "A renter sent you an offer.",
    });
    return res.status(201).json({
      success: true,
      message: "Offer sent. The owner can now review it.",
      deal,
      notificationWarning: notificationCreated ? undefined : "The offer was saved, but its notification could not be created.",
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not create offer." });
  }
};

const acceptOffer = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const property = await Property.findById(req.params.propertyId);
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    if (property.owner.toString() !== owner) {
      return res.status(403).json({ success: false, message: "Only the property owner can review this offer." });
    }
    const renter = req.body.renter;
    if (!mongoose.isValidObjectId(renter)) {
      return res.status(400).json({ success: false, message: "Choose a valid renter offer." });
    }
    const deal = await Deal.findOne({ property: property._id, renter });
    if (!deal?.offerAmount || deal.status !== "pending") {
      return res.status(400).json({ success: false, message: "This offer is no longer awaiting review." });
    }
    if (!property.isAvailable) {
      return res.status(409).json({ success: false, message: "This property is no longer available." });
    }
    const anotherAcceptedOffer = await Deal.exists({
      property: property._id,
      renter: { $ne: renter },
      status: "accepted",
    });
    if (anotherAcceptedOffer) {
      return res.status(409).json({ success: false, message: "Another offer has already been accepted for this property." });
    }

    deal.ownerAccepted = true;
    deal.status = "accepted";
    await deal.save();
    const notificationCreated = await notifyUser({
      recipient: renter,
      actor: owner,
      property: property._id,
      type: "offer_accepted",
      text: "The owner accepted your offer. Review it and confirm to finalize the deal.",
    });
    return res.json({
      success: true,
      deal,
      message: "Offer accepted. The renter can now confirm the deal.",
      notificationWarning: notificationCreated ? undefined : "The offer was accepted, but its notification could not be created.",
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not accept this offer." });
  }
};

const rejectOffer = async (req, res) => {
  try {
    const owner = req.auth.userId;
    const property = await Property.findById(req.params.propertyId);
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    if (property.owner.toString() !== owner) {
      return res.status(403).json({ success: false, message: "Only the property owner can review this offer." });
    }
    const renter = req.body.renter;
    if (!mongoose.isValidObjectId(renter)) {
      return res.status(400).json({ success: false, message: "Choose a valid renter offer." });
    }
    const deal = await Deal.findOne({ property: property._id, renter });
    if (!deal?.offerAmount || deal.status !== "pending") {
      return res.status(400).json({ success: false, message: "This offer is no longer awaiting review." });
    }

    deal.status = "rejected";
    await deal.save();
    const notificationCreated = await notifyUser({
      recipient: renter,
      actor: owner,
      property: property._id,
      type: "offer_rejected",
      text: "The owner declined your offer. You can discuss another offer in chat.",
    });
    return res.json({
      success: true,
      deal,
      message: "Offer declined.",
      notificationWarning: notificationCreated ? undefined : "The offer was declined, but its notification could not be created.",
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not decline this offer." });
  }
};

const confirmDeal = async (req, res) => {
  try {
    const renter = req.auth.userId;
    const property = await Property.findById(req.params.propertyId);
    if (!property || !property.isAvailable) {
      return res.status(409).json({ success: false, message: "This property is no longer available." });
    }
    if (property.owner.toString() === renter) {
      return res.status(403).json({ success: false, message: "Only the renter can finalize an accepted offer." });
    }

    const deal = await Deal.findOne({ property: property._id, renter });
    if (!deal || deal.status !== "accepted" || !deal.ownerAccepted) {
      return res.status(400).json({ success: false, message: "Wait for the owner to accept your offer before confirming." });
    }

    const propertyUpdate = await Property.updateOne(
      { _id: property._id, isAvailable: true },
      { $set: { isAvailable: false, bookingStatus: "booked" } }
    );
    if (propertyUpdate.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "This property is no longer available." });
    }

    deal.renterAccepted = true;
    deal.status = "confirmed";
    await deal.save();
    let notificationWarning;
    try {
      const [notificationCreated, messageSenders, messageRecipients, otherOffers] = await Promise.all([
        notifyUser({
          recipient: property.owner,
          actor: renter,
          property: property._id,
          type: "deal_confirmed",
          text: "The renter confirmed the accepted offer. The deal is finalized.",
        }),
        Message.distinct("sender", { property: property._id, sender: { $nin: [property.owner, renter] } }),
        Message.distinct("recipient", { property: property._id, recipient: { $nin: [property.owner, renter] } }),
        Deal.distinct("renter", { property: property._id, renter: { $ne: renter }, status: { $in: ["pending", "accepted"] } }),
      ]);
      const otherInterestedUsers = [...new Set([...messageSenders, ...messageRecipients, ...otherOffers].map(String))]
        .filter((userId) => userId !== String(property.owner) && userId !== String(renter));
      const bookingNotifications = await Promise.all(otherInterestedUsers.map((recipient) => notifyUser({
        recipient,
        actor: renter,
        property: property._id,
        type: "property_booked",
        text: "This property has already been booked by someone else.",
      })));
      if (otherOffers.length) {
        await Deal.updateMany(
          { property: property._id, renter: { $ne: renter }, status: { $in: ["pending", "accepted"] } },
          { $set: { status: "rejected", ownerAccepted: false, renterAccepted: false } }
        );
      }
      if (!notificationCreated || bookingNotifications.some((created) => !created)) {
        notificationWarning = "The deal was confirmed, but some participants could not be notified.";
      }
    } catch (error) {
      console.error("Deal confirmation follow-up failed:", error?.name || "Error");
      notificationWarning = "The deal was confirmed, but some participants could not be notified.";
    }
    return res.json({
      success: true,
      deal,
      message: "Deal confirmed. The property is now unavailable.",
      notificationWarning,
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not confirm this deal." });
  }
};

module.exports = { getDeal, listMyOrders, getConfirmedContacts, createOffer, acceptOffer, rejectOffer, confirmDeal };
