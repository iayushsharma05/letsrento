const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");
const { sendOfferEmails } = require("../services/email.service");
const {
  canJoinSharingRoom,
  sharingReservationAvailabilityFilter,
  sharingReservationUpdate,
  sharingReservationRollbackUpdate,
} = require("../utils/pgInventory");
const {
  availableRoomNumbers,
  availableBedSlots,
  bookingCondition,
  reserveBedUpdate,
  cancelBedUpdate,
} = require("../utils/pgRoomInventory");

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
      status: { $in: dashboard ? ["pending", "accepted", "confirmed", "cancelled"] : ["accepted", "confirmed", "cancelled"] },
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
        sharingType: deal.sharingType,
        roomTypeId: deal.roomTypeId,
        roomCapacity: deal.roomCapacity,
        roomsRequested: deal.roomsRequested,
        inventoryMode: deal.inventoryMode,
        roomNumber: deal.roomNumber,
        bedNumber: deal.bedNumber,
        securityDeposit: deal.securityDeposit,
        bookingSource: deal.bookingSource,
        createdAt: deal.createdAt,
        confirmedAt: deal.confirmedAt,
        cancelledAt: deal.cancelledAt,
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
    if (!property || !property.isAvailable || property.status === "archived") {
      return res.status(400).json({ success: false, message: "This property is no longer available." });
    }
    if (property.owner.toString() === renter) {
      return res.status(403).json({ success: false, message: "Property owners cannot create a renter offer." });
    }
    if (!["tenant", "buyer"].includes(req.auth.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to tenant mode before creating a rental offer." });
    }

    let offerAmount = Number(req.body.offerAmount);
    let securityDeposit = 0;
    let roomTypeId;
    const moveInDate = req.body.moveInDate ? new Date(req.body.moveInDate) : undefined;
    if (moveInDate && Number.isNaN(moveInDate.getTime())) {
      return res.status(400).json({ success: false, message: "Enter a valid move-in date." });
    }
    let sharingType;
    let roomCapacity;
    if (property.propertyType === "PG") {
      sharingType = req.body.sharingType;
      if (property.roomTypes?.length) {
        roomTypeId = String(req.body.roomTypeId || sharingType || "");
        const roomType = property.roomTypes.find((option) => option.sharingType === roomTypeId);
        if (!roomType || !availableRoomNumbers(property, roomTypeId).length) {
          return res.status(409).json({ success: false, message: "Choose a PG sharing type with an available bed." });
        }
        sharingType = roomType.sharingType;
        roomCapacity = roomType.capacity;
        securityDeposit = roomType.securityDeposit;
      } else if (property.roomCapacities?.length) {
        roomCapacity = Number(req.body.roomCapacity);
        const capacity = property.roomCapacities.find((room) => room.capacity === roomCapacity);
        const rate = property.sharingRates.find((option) => option.sharing === sharingType);
        if (!rate || !capacity || !canJoinSharingRoom(capacity, sharingType)) {
          return res.status(409).json({ success: false, message: "Choose a sharing and room capacity that still has a spot available." });
        }
      } else {
        const option = property.roomOptions.find((room) => room.sharing === sharingType);
        if (!option || option.availableRooms < 1) {
          return res.status(409).json({ success: false, message: "Choose a PG sharing option that still has rooms available." });
        }
      }
    }
    if (!Number.isFinite(offerAmount) || offerAmount <= 0) {
      return res.status(400).json({ success: false, message: "Enter a valid offer amount." });
    }

    const offerUpdate = {
      $set: {
        owner: property.owner,
        offerAmount,
        securityDeposit,
        ...(sharingType ? { sharingType } : {}),
        ...(roomTypeId ? { roomTypeId, roomCapacity, inventoryMode: "physical_room" } : {}),
        ...(!roomTypeId && roomCapacity ? { roomCapacity, inventoryMode: "shared_slot" } : {}),
        moveInDate: moveInDate || null,
        offerNote: String(req.body.offerNote || "").trim(),
        offerCreatedBy: renter,
        ownerAccepted: false,
        renterAccepted: false,
        status: "pending",
      },
    };
    if (!sharingType) offerUpdate.$unset = { sharingType: "", roomTypeId: "", roomCapacity: "", roomsRequested: "", inventoryMode: "", roomNumber: "", bedNumber: "", pgBookingId: "", bookingSource: "", confirmedAt: "", cancelledAt: "" };
    else if (roomCapacity) offerUpdate.$unset = { roomsRequested: "", roomNumber: "", bedNumber: "", pgBookingId: "", bookingSource: "", confirmedAt: "", cancelledAt: "" };
    const deal = await Deal.findOneAndUpdate(
      { property: property._id, renter },
      offerUpdate,
      { upsert: true, returnDocument: "after", runValidators: true }
    );
    const notificationCreated = await notifyUser({
      recipient: property.owner,
      actor: renter,
      property: property._id,
      type: "offer_received",
      text: "A renter sent you an offer.",
    });

    // Send free transactional emails via Brevo (non-blocking).
    try {
      const [ownerUser, renterUser] = await Promise.all([
        User.findById(property.owner).select("firstName lastName email").lean(),
        User.findById(renter).select("firstName lastName email").lean(),
      ]);
      await sendOfferEmails({ owner: ownerUser, renter: renterUser, property, deal });
    } catch (emailError) {
      console.error("Offer email notification failed:", emailError?.name || "Error");
    }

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

const reservePhysicalPgBooking = async ({ property, deal, renter, expectedStatus }) => {
  const roomTypeId = deal.roomTypeId || deal.sharingType;
  const roomType = property.roomTypes?.find((option) => option.sharingType === roomTypeId);
  if (!roomType || roomType.securityDeposit !== Number(deal.securityDeposit || 0)) {
    throw Object.assign(
      new Error("The selected PG room type has changed. Refresh the offer and try again."),
      { statusCode: 409 }
    );
  }

  const bedSlots = availableBedSlots(property, roomTypeId);
  if (!bedSlots.length) {
    throw Object.assign(
      new Error("The last bed for this sharing type was just booked. Refresh the listing."),
      { statusCode: 409 }
    );
  }

  const bookingId = new mongoose.Types.ObjectId().toString();
  const confirmedAt = new Date();
  const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });
  let roomNumber = "";
  let bedNumber = 0;
  const session = await mongoose.startSession();
  try {
    for (const slot of bedSlots) {
      try {
        await session.withTransaction(async () => {
          const reservation = await Property.updateOne(
            {
              _id: property._id,
              isAvailable: true,
              ...bookingCondition(slot.roomNumber, bookingId, roomTypeId, slot.bedNumber),
            },
            reserveBedUpdate(slot.roomNumber, {
              bookingId,
              bedNumber: slot.bedNumber,
              sharingType: roomTypeId,
              deal: deal._id,
              renter,
              source: "ONLINE",
              createdAt: confirmedAt,
              confirmedAt,
            }),
            { session, updatePipeline: true }
          );
          if (reservation.modifiedCount !== 1) throw conflict("That bed was just taken.");
          const confirmation = await Deal.updateOne(
            {
              _id: deal._id,
              property: property._id,
              renter,
              status: expectedStatus,
              ...(expectedStatus === "accepted" ? { ownerAccepted: true } : {}),
            },
            {
              $set: {
                ownerAccepted: true,
                renterAccepted: true,
                status: "confirmed",
                roomTypeId,
                roomCapacity: roomType.capacity,
                roomNumber: slot.roomNumber,
                bedNumber: slot.bedNumber,
                pgBookingId: bookingId,
                bookingSource: "ONLINE",
                confirmedAt,
              },
            },
            { session }
          );
          if (confirmation.modifiedCount !== 1) throw conflict("This offer has already been accepted or changed.");
        });
        roomNumber = slot.roomNumber;
        bedNumber = slot.bedNumber;
        break;
      } catch (error) {
        if (error.statusCode === 409) continue;
        throw error;
      }
    }
    if (!roomNumber) {
      throw conflict("The last bed for this sharing type was just booked. Refresh the listing.");
    }
  } finally {
    await session.endSession();
  }

  Object.assign(deal, {
    ownerAccepted: true,
    renterAccepted: true,
    status: "confirmed",
    roomTypeId,
    roomCapacity: roomType.capacity,
    roomNumber,
    bedNumber,
    pgBookingId: bookingId,
    bookingSource: "ONLINE",
    confirmedAt,
  });
  return { roomNumber, bedNumber };
};

const acceptOffer = async (req, res) => {
  try {
    const owner = req.auth.userId;
    if (!["owner", "seller"].includes(req.auth.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to owner mode before reviewing offers." });
    }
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
    if (property.propertyType === "PG" && deal.inventoryMode === "physical_room") {
      let booking;
      try {
        booking = await reservePhysicalPgBooking({ property, deal, renter, expectedStatus: "pending" });
      } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        throw error;
      }
      const { roomNumber, bedNumber } = booking;
      let notificationWarning;
      try {
        const notificationCreated = await notifyUser({
          recipient: renter,
          actor: owner,
          property: property._id,
          type: "deal_confirmed",
          text: `Your PG booking is confirmed. Room ${roomNumber}, bed ${bedNumber} is assigned.`,
        });
        if (!notificationCreated) notificationWarning = "Booking confirmed, but the renter could not be notified.";
      } catch (error) {
        console.error("PG booking notification failed:", error?.name || "Error");
        notificationWarning = "Booking confirmed, but the renter could not be notified.";
      }
      return res.json({
        success: true,
        deal,
        message: `Booking confirmed. Room ${roomNumber}, bed ${bedNumber} is assigned.`,
        notificationWarning,
      });
    }
    if (property.propertyType === "PG" && deal.inventoryMode === "shared_slot" && deal.roomCapacity) {
      const roomOption = property.roomCapacities.find((option) => option.capacity === deal.roomCapacity);
      if (!roomOption || !canJoinSharingRoom(roomOption, deal.sharingType)) {
        return res.status(409).json({ success: false, message: "That room no longer has a matching sharing spot available." });
      }
    } else if (property.propertyType === "PG" && deal.roomCapacity) {
      const roomOption = property.roomCapacities.find((option) => option.capacity === deal.roomCapacity);
      if (!roomOption || roomOption.availableRooms < deal.roomsRequested) {
        return res.status(409).json({ success: false, message: "That room capacity is no longer available. Ask the owner about another option." });
      }
    } else if (property.propertyType === "PG") {
      const roomOption = property.roomOptions.find((option) => option.sharing === deal.sharingType);
      if (!roomOption || roomOption.availableRooms < 1) {
        return res.status(409).json({ success: false, message: "That PG sharing option is no longer available. Ask the owner about another option." });
      }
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
  } catch (error) {
    console.error("PG offer acceptance failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not accept this offer." });
  }
};

const rejectOffer = async (req, res) => {
  try {
    const owner = req.auth.userId;
    if (!["owner", "seller"].includes(req.auth.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to owner mode before reviewing offers." });
    }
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

    let pgRoomReserved = false;
    let pgInventorySoldOut = false;
    if (
      property.propertyType === "PG"
      && property.physicalRooms?.length
      && (property.pgInventoryMode === "dynamic" || deal.inventoryMode === "physical_room")
    ) {
      try {
        await reservePhysicalPgBooking({ property, deal, renter, expectedStatus: "accepted" });
      } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        throw error;
      }
      pgRoomReserved = true;
    } else if (property.propertyType === "PG" && deal.inventoryMode === "shared_slot" && deal.roomCapacity) {
      const reservation = await Property.updateOne(
        {
          _id: property._id,
          isAvailable: true,
          ...sharingReservationAvailabilityFilter(deal.roomCapacity, deal.sharingType),
        },
        sharingReservationUpdate(deal.roomCapacity, deal.sharingType)
      );
      if (reservation.modifiedCount !== 1) {
        return res.status(409).json({ success: false, message: "That sharing spot was just taken. Ask the owner about another room." });
      }
      pgRoomReserved = true;
      const confirmation = await Deal.updateOne(
        { _id: deal._id, status: "accepted", ownerAccepted: true },
        { $set: { renterAccepted: true, status: "confirmed" } }
      );
      if (confirmation.modifiedCount !== 1) {
        await Property.updateOne(
          { _id: property._id, "roomCapacities.capacity": deal.roomCapacity },
          sharingReservationRollbackUpdate(deal.roomCapacity, deal.sharingType)
        );
        return res.status(409).json({ success: false, message: "This offer has already been confirmed or changed." });
      }
      deal.renterAccepted = true;
      deal.status = "confirmed";
      const currentProperty = await Property.findById(property._id).select("roomCapacities");
      const hasRoomsAvailable = currentProperty.roomCapacities.some((option) => option.availableRooms > 0);
      if (!hasRoomsAvailable) {
        pgInventorySoldOut = true;
        await Property.updateOne(
          { _id: property._id, isAvailable: true },
          { $set: { isAvailable: false, bookingStatus: "booked" } }
        );
      }
    } else if (property.propertyType === "PG" && deal.roomCapacity) {
      const reservation = await Property.updateOne(
        {
          _id: property._id,
          isAvailable: true,
          roomCapacities: { $elemMatch: { capacity: deal.roomCapacity, availableRooms: { $gte: deal.roomsRequested } } },
        },
        { $inc: { "roomCapacities.$.availableRooms": -deal.roomsRequested } }
      );
      if (reservation.modifiedCount !== 1) {
        return res.status(409).json({ success: false, message: "Not enough rooms remain for this group size." });
      }
      pgRoomReserved = true;
      const confirmation = await Deal.updateOne(
        { _id: deal._id, status: "accepted", ownerAccepted: true },
        { $set: { renterAccepted: true, status: "confirmed" } }
      );
      if (confirmation.modifiedCount !== 1) {
        await Property.updateOne(
          { _id: property._id, "roomCapacities.capacity": deal.roomCapacity },
          { $inc: { "roomCapacities.$.availableRooms": deal.roomsRequested } }
        );
        return res.status(409).json({ success: false, message: "This offer has already been confirmed or changed." });
      }
      deal.renterAccepted = true;
      deal.status = "confirmed";
      const currentProperty = await Property.findById(property._id).select("roomCapacities");
      const hasRoomsAvailable = currentProperty.roomCapacities.some((option) => option.availableRooms > 0);
      if (!hasRoomsAvailable) {
        pgInventorySoldOut = true;
        await Property.updateOne(
          { _id: property._id, isAvailable: true },
          { $set: { isAvailable: false, bookingStatus: "booked" } }
        );
      }
    } else if (property.propertyType === "PG") {
      const reservation = await Property.updateOne(
        {
          _id: property._id,
          isAvailable: true,
          roomOptions: { $elemMatch: { sharing: deal.sharingType, availableRooms: { $gt: 0 } } },
        },
        { $inc: { "roomOptions.$.availableRooms": -1 } }
      );
      if (reservation.modifiedCount !== 1) {
        return res.status(409).json({ success: false, message: "That PG sharing option is no longer available." });
      }
      pgRoomReserved = true;
      const confirmation = await Deal.updateOne(
        { _id: deal._id, status: "accepted", ownerAccepted: true },
        { $set: { renterAccepted: true, status: "confirmed" } }
      );
      if (confirmation.modifiedCount !== 1) {
        await Property.updateOne(
          { _id: property._id, "roomOptions.sharing": deal.sharingType },
          { $inc: { "roomOptions.$.availableRooms": 1 } }
        );
        return res.status(409).json({ success: false, message: "This offer has already been confirmed or changed." });
      }
      deal.renterAccepted = true;
      deal.status = "confirmed";
      const currentProperty = await Property.findById(property._id).select("roomOptions");
      const hasRoomsAvailable = currentProperty.roomOptions.some((option) => option.availableRooms > 0);
      if (!hasRoomsAvailable) {
        pgInventorySoldOut = true;
        await Property.updateOne(
          { _id: property._id, isAvailable: true },
          { $set: { isAvailable: false, bookingStatus: "booked" } }
        );
      }
    } else {
      const propertyUpdate = await Property.updateOne(
        { _id: property._id, isAvailable: true },
        { $set: { isAvailable: false, bookingStatus: "booked" } }
      );
      if (propertyUpdate.modifiedCount !== 1) {
        return res.status(409).json({ success: false, message: "This property is no longer available." });
      }
      deal.renterAccepted = true;
      deal.status = "confirmed";
      try {
        await deal.save();
      } catch (error) {
        await Property.updateOne({ _id: property._id, bookingStatus: "booked" }, { $set: { isAvailable: true }, $unset: { bookingStatus: "" } });
        throw error;
      }
    }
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
        pgRoomReserved && !pgInventorySoldOut
          ? Promise.resolve([])
          : Message.distinct("sender", { property: property._id, sender: { $nin: [property.owner, renter] } }),
        pgRoomReserved && !pgInventorySoldOut
          ? Promise.resolve([])
          : Message.distinct("recipient", { property: property._id, recipient: { $nin: [property.owner, renter] } }),
        pgRoomReserved && !pgInventorySoldOut
          ? Promise.resolve([])
          : Deal.distinct("renter", { property: property._id, renter: { $ne: renter }, status: { $in: ["pending", "accepted"] } }),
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
      message: pgRoomReserved && !pgInventorySoldOut
        ? "Deal confirmed. The selected sharing spot was reserved."
        : "Deal confirmed. The property is now unavailable.",
      notificationWarning,
    });
  } catch (error) {
    console.error("Deal confirmation failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error",
      code: error?.code,
    });
    return res.status(500).json({ success: false, message: "Could not confirm this deal." });
  }
};

const cancelDeal = async (req, res) => {
  try {
    const renter = req.auth.userId;
    if (!["tenant", "buyer"].includes(req.auth.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to tenant mode to cancel a PG booking." });
    }
    const property = await Property.findById(req.params.propertyId);
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    const deal = await Deal.findOne({ property: property._id, renter });
    if (!deal || deal.status !== "confirmed" || deal.inventoryMode !== "physical_room") {
      return res.status(409).json({ success: false, message: "This PG booking cannot be cancelled." });
    }
    const cancelledAt = new Date();
    const session = await mongoose.startSession();
    const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });
    try {
      await session.withTransaction(async () => {
        const cancellation = await Property.updateOne(
          {
            _id: property._id,
            physicalRooms: {
              $elemMatch: {
                bookings: { $elemMatch: { bookingId: String(deal.pgBookingId), source: "ONLINE", status: "active" } },
              },
            },
          },
          cancelBedUpdate(deal.pgBookingId, cancelledAt, property.pgInventoryMode === "dynamic"),
          { session, updatePipeline: true }
        );
        if (cancellation.modifiedCount !== 1) throw conflict("This PG booking is already cancelled or its bed allocation has changed.");
        const update = await Deal.updateOne(
          { _id: deal._id, renter, status: "confirmed", bookingSource: "ONLINE" },
          { $set: { status: "cancelled", cancelledAt } },
          { session }
        );
        if (update.modifiedCount !== 1) throw conflict("This booking changed before cancellation could be completed.");
      });
    } catch (error) {
      if (error.statusCode === 409) {
        return res.status(409).json({ success: false, message: error.message });
      }
      throw error;
    } finally {
      await session.endSession();
    }
    deal.status = "cancelled";
    deal.cancelledAt = cancelledAt;
    return res.json({
      success: true,
      deal,
      message: `Booking cancelled. Room ${deal.roomNumber}, bed ${deal.bedNumber} is available again.`,
    });
  } catch (error) {
    console.error("PG booking cancellation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not cancel this PG booking." });
  }
};

module.exports = {
  getDeal,
  listMyOrders,
  getConfirmedContacts,
  createOffer,
  acceptOffer,
  rejectOffer,
  confirmDeal,
  cancelDeal,
};
