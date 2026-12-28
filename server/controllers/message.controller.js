const mongoose = require("mongoose");
const Message = require("../models/Message");
const Property = require("../models/Property");
const Deal = require("../models/Deal");
const User = require("../models/User");
const Notification = require("../models/Notification");
const notifyUser = require("../services/notification.service");
const { publishUpdate } = require("../services/live.service");
const chatImageStorage = require("../services/chatImageStorage");
const {
  messageEncryptionConfigured,
  encryptMessage,
  readMessageText,
  encryptMessageImage,
  readMessageImage,
} = require("../services/messageEncryption");
const { roomTypeSummary, physicalInventorySummary } = require("../utils/pgRoomInventory");

function publicMessage(message, text) {
  const { _id, sender, createdAt, updatedAt, deliveredAt, seenAt, kind } = message;
  const attachments = (message.attachments || []).map((attachment, index) => ({
    index,
    mimeType: attachment.mimeType,
    size: attachment.size,
  }));
  return { _id, sender, text, kind: kind || "text", attachments, createdAt, updatedAt, deliveredAt, seenAt };
}

function preview(message) {
  try {
    return readMessageText(message).trim() || (message.kind === "image" ? "Image" : "Message");
  } catch {
    // One damaged message must not prevent the user from opening other threads.
    return "Message unavailable";
  }
}

const conversation = async (req, res) => {
  let failureStage = "property lookup";
  try {
    const { userId } = req.auth;
    if (!mongoose.isObjectIdOrHexString(req.params.propertyId)) {
      return res.status(400).json({ success: false, message: "Invalid property." });
    }
    const property = await Property.findById(req.params.propertyId)
      .select([
        "title owner images propertyType roomCapacities sharingRates roomOptions roomTypes pgInventoryMode",
        "physicalRooms.roomTypeId physicalRooms.sharingType physicalRooms.capacity physicalRooms.manualBlocked",
        "physicalRooms.blockedBeds physicalRooms.bookings.status physicalRooms.bookings.bedNumber physicalRooms.bookings.source",
      ].join(" "))
      .lean();
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    const isOwner = String(property.owner) === userId;
    if (!isOwner && req.query.participant && String(req.query.participant) !== String(property.owner)) {
      return res.status(403).json({ success: false, message: "You cannot access this conversation." });
    }
    const other = isOwner ? req.query.participant : property.owner;
    if (other && !mongoose.isObjectIdOrHexString(other)) {
      return res.status(400).json({ success: false, message: "Invalid participant." });
    }
    if (other && String(other) === userId) {
      return res.status(400).json({ success: false, message: "Invalid participant." });
    }
    const filter = {
      property: property._id,
      $or: [{ sender: other, recipient: userId }, { sender: userId, recipient: other }],
    };
    const hasThread = isOwner && other ? await Message.exists(filter) : false;
    const hasDeal = isOwner && other ? await Deal.exists({ property: property._id, renter: other }) : false;
    if (isOwner && other && !hasThread && !hasDeal) {
      return res.status(403).json({ success: false, message: "You can only access a conversation with a renter who contacted you or has a deal for this property." });
    }
    failureStage = "message lookup";
    const after = Date.parse(req.query.after);
    // A receipt can change a message sent before the last one in the thread.
    if (Number.isFinite(after)) filter.updatedAt = { $gte: new Date(after) };
    const messages = other
      ? await Message.find(filter)
        .select("text encryptedText property sender recipient createdAt updatedAt deliveredAt seenAt kind attachments.mimeType attachments.size")
        .sort({ createdAt: 1, _id: 1 }).lean()
      : [];
    failureStage = "message decryption";
    let unreadableCount = 0;
    let firstDecryptionErrorName;
    const publicMessages = messages.map((message) => {
      try {
        return publicMessage(message, readMessageText(message));
      } catch (error) {
        unreadableCount += 1;
        firstDecryptionErrorName ||= error?.name || "Error";
        return publicMessage(message, "Message unavailable");
      }
    });
    if (unreadableCount) {
      console.error("Chat messages could not be decrypted:", {
        count: unreadableCount,
        errorName: firstDecryptionErrorName,
      });
    }
    failureStage = "participant lookup";
    const canIdentify = other && !Number.isFinite(after) && (!isOwner || hasThread || hasDeal);
    const participant = canIdentify
      ? await User.findById(other).select("firstName lastName profilePicture isPhoneVerified").lean()
      : undefined;
    res.json({
      success: true,
      property: {
        id: property._id,
        title: property.title,
        owner: property.owner,
        image: property.images?.[0],
        propertyType: property.propertyType,
        roomCapacities: property.roomCapacities,
        sharingRates: property.sharingRates,
        roomOptions: property.roomOptions,
        roomTypes: property.roomTypes?.length
          ? roomTypeSummary(property.roomTypes, property.physicalRooms || [])
          : property.roomTypes,
        pgAvailability: property.propertyType === "PG" && property.physicalRooms?.length
          ? physicalInventorySummary(property.physicalRooms)
          : undefined,
        pgInventoryMode: property.pgInventoryMode,
      },
      participant, messages: publicMessages,
    });
  } catch (error) {
    console.error("Conversation load failed:", {
      stage: failureStage,
      name: error?.name || "Error",
      code: error?.code,
    });
    res.status(500).json({ success: false, message: "Could not load this conversation." });
  }
};

const conversations = async (req, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.auth.userId);
    // Reduce to one row per thread before joining people and properties.
    const [latest, unread] = await Promise.all([
      Message.aggregate([
        { $match: { $or: [{ sender: userId }, { recipient: userId }] } },
          { $project: {
            property: 1, sender: 1, recipient: 1, createdAt: 1, deliveredAt: 1, seenAt: 1, text: 1, encryptedText: 1, kind: 1,
          } },
        { $sort: { createdAt: -1, _id: -1 } },
        { $group: {
          _id: { property: "$property", other: { $cond: [{ $eq: ["$sender", userId] }, "$recipient", "$sender"] } },
          latest: { $first: "$$ROOT" },
        } },
        { $sort: { "latest.createdAt": -1, "latest._id": -1 } },
      ]),
      Notification.aggregate([
        { $match: { recipient: userId, type: "message_received", readAt: { $exists: false } } },
        { $group: { _id: { property: "$property", other: "$actor" }, count: { $sum: 1 } } },
      ]),
    ]);
    const [people, properties] = await Promise.all([
      User.find({ _id: { $in: latest.map((row) => row._id.other) } }).select("firstName lastName profilePicture isPhoneVerified").lean(),
      Property.find({ _id: { $in: latest.map((row) => row._id.property) } }).select("title owner").lean(),
    ]);
    const names = new Map(people.map((person) => [String(person._id), person]));
    const listings = new Map(properties.map((property) => [String(property._id), property]));
    const key = (id) => id.property + ":" + id.other;
    const counts = new Map(unread.map((row) => [key(row._id), row.count]));
    const threads = [];
    for (const row of latest) {
      const property = listings.get(String(row._id.property));
      const participant = names.get(String(row._id.other));
      if (!property || !participant) continue;
      const message = row.latest;
      threads.push({
        propertyId: property._id, propertyTitle: property.title, participant,
        isOwner: property.owner.equals(userId), sentByMe: message.sender.equals(userId),
        deliveredAt: message.deliveredAt, seenAt: message.seenAt,
        lastMessage: preview(message), updatedAt: message.createdAt, unread: counts.get(key(row._id)) || 0,
      });
    }
    res.json({ success: true, conversations: threads });
  } catch {
    res.status(500).json({ success: false, message: "Could not load your inbox." });
  }
};

const validReceiptIds = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 100 &&
  ids.every((id) => typeof id === "string" && mongoose.isObjectIdOrHexString(id));

const acknowledgeDelivery = async (req, res) => {
  const ids = req.body?.messageIds;
  if (!validReceiptIds(ids)) return res.status(400).json({ message: "Invalid delivery receipt." });
  try {
    const filter = {
      _id: { $in: ids }, recipient: req.auth.userId, deliveredAt: { $exists: false },
    };
    const senders = await Message.distinct("sender", filter);
    if (!senders.length) return res.json({ updated: 0 });
    const result = await Message.updateMany(filter, { $set: { deliveredAt: new Date() } });
    if (result.modifiedCount) senders.forEach((sender) => publishUpdate(sender, "receipt"));
    return res.json({ updated: result.modifiedCount });
  } catch {
    return res.status(500).json({ message: "Could not record message delivery." });
  }
};

const readConversation = async (req, res) => {
  if (![req.body?.participant, req.params.propertyId].every((id) => mongoose.isObjectIdOrHexString(id))) {
    return res.status(400).json({ message: "Invalid conversation." });
  }
  try {
    const { participant, messageIds } = req.body;
    const recipient = req.auth.userId;
    const property = req.params.propertyId;
    const listing = await Property.findById(property).select("owner");
    if (!listing) return res.status(404).json({ message: "Property not found." });
    const isOwner = String(listing.owner) === recipient;
    if (!isOwner && String(listing.owner) !== String(participant)) {
      return res.status(403).json({ message: "You cannot access this conversation." });
    }
    const renter = isOwner ? participant : recipient;
    const [hasThread, hasDeal] = await Promise.all([
      Message.exists({
        property,
        $or: [{ sender: recipient, recipient: participant }, { sender: participant, recipient }],
      }),
      Deal.exists({ property, renter }),
    ]);
    if (!hasThread && !hasDeal) return res.status(403).json({ message: "You cannot access this conversation." });
    const now = new Date();
    const notifications = {
      recipient, actor: participant, property,
      type: "message_received", readAt: { $exists: false },
    };
    // Older clients clear notifications without evidence that any specific bubble was visible.
    if (messageIds !== undefined) {
      if (!validReceiptIds(messageIds)) return res.status(400).json({ message: "Invalid seen receipt." });
      const result = await Message.updateMany({
        _id: { $in: messageIds }, sender: participant, recipient, property, seenAt: { $exists: false },
      }, [{
        $set: { seenAt: now, deliveredAt: { $ifNull: ["$deliveredAt", now] } },
      }], { updatePipeline: true });
      if (result.modifiedCount) publishUpdate(participant, "receipt");
      notifications.$or = [{ messageId: { $in: messageIds } }, { messageId: { $exists: false } }];
    }
    const result = await Notification.updateMany(notifications, { $set: { readAt: now } });
    if (result.modifiedCount) publishUpdate(req.auth.userId, "read");
    return res.json({ updated: result.modifiedCount });
  } catch {
    return res.status(400).json({ message: "Could not update read status." });
  }
};

const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const hasValidImageSignature = (file) => {
  if (!Buffer.isBuffer(file.buffer)) return false;
  if (file.mimetype === "image/jpeg") {
    return file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  }
  if (file.mimetype === "image/png") {
    return file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return file.mimetype === "image/webp"
    && file.buffer.toString("ascii", 0, 4) === "RIFF"
    && file.buffer.toString("ascii", 8, 12) === "WEBP";
};

const sendMessage = async (req, res) => {
  if (!messageEncryptionConfigured()) {
    return res.status(503).json({ success: false, message: "Chat encryption is unavailable. Please try again later." });
  }
  let failureStage = "request validation";
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.propertyId)) {
      return res.status(400).json({ success: false, message: "Invalid property." });
    }
    const sender = req.auth.userId;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const images = Array.isArray(req.files) ? req.files : [];
    if ((!text && !images.length) || text.length > 1000) {
      return res.status(400).json({ success: false, message: "Enter a message of up to 1,000 characters." });
    }
    if (images.length > 4 || images.some((file) => (
      !allowedImageTypes.has(file.mimetype)
      || file.size > 3 * 1024 * 1024
      || !hasValidImageSignature(file)
    ))) {
      return res.status(400).json({ success: false, message: "Attach up to four valid JPEG, PNG, or WebP images (3 MB maximum each)." });
    }
    failureStage = "property lookup";
    const property = await Property.findById(req.params.propertyId).select("owner");
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    const recipient = property.owner.toString() === sender ? req.body.recipient : property.owner;
    if (!recipient) return res.status(400).json({ success: false, message: "Choose a renter to reply to." });
    if (property.owner.toString() === sender) {
      if (!mongoose.isValidObjectId(recipient)) {
        return res.status(400).json({ success: false, message: "Choose a valid renter to reply to." });
      }
      const isConversationParticipant = await Message.exists({
        property: property._id,
        sender: recipient,
        recipient: sender,
      });
      if (!isConversationParticipant && !await Deal.exists({ property: property._id, renter: recipient })) {
        return res.status(403).json({ success: false, message: "You can only reply to a renter who contacted you about this property." });
      }
    }
    const fields = { _id: new mongoose.Types.ObjectId(), property: property._id, sender, recipient };
    const uploadedPublicIds = [];
    let message;
    try {
      const attachments = [];
      for (const [index, file] of images.entries()) {
        const encryptedData = encryptMessageImage(fields, file.buffer);
        let publicId;
        if (chatImageStorage.configured()) {
          try {
            publicId = await chatImageStorage.uploadEncrypted(fields._id, index, encryptedData);
            uploadedPublicIds.push(publicId);
          } catch (error) {
            console.error("Chat image upload failed; using encrypted database storage:", {
              name: error?.name || "Error",
              code: error?.code,
              httpCode: error?.http_code,
            });
          }
        }
        attachments.push({
          ...(publicId ? { cloudinaryPublicId: publicId } : { encryptedData }),
          mimeType: file.mimetype,
          size: file.size,
        });
      }
      failureStage = "message persistence";
      message = await Message.create({
        ...fields,
        encryptedText: encryptMessage(fields, text),
        kind: images.length ? "image" : "text",
        attachments,
      });
    } catch (error) {
      const cleanup = await Promise.allSettled(uploadedPublicIds.map((publicId) => chatImageStorage.deleteEncrypted(publicId)));
      cleanup.forEach((result) => {
        if (result.status === "rejected") {
          console.error("Could not remove an orphaned chat image:", result.reason?.name || "Error");
        }
      });
      throw error;
    }
    try {
      publishUpdate(sender, "sent");
    } catch (error) {
      console.error("Sent message update could not be published:", error?.name || "Error");
    }
    let notificationCreated = false;
    try {
      notificationCreated = await notifyUser({
        recipient,
        actor: sender,
        property: property._id,
        messageId: message._id,
        type: "message_received",
        text: "You received a new message.",
      });
    } catch (error) {
      console.error("Message notification failed:", error?.name || "Error");
    }
    res.status(201).json({
      success: true,
      message: { ...publicMessage(message, text), recipient: message.recipient, property: message.property },
      notificationWarning: notificationCreated ? undefined : "The message was sent, but its notification could not be created.",
    });
  } catch (error) {
    console.error("Chat message send failed:", {
      stage: failureStage,
      name: error?.name || "Error",
      code: error?.code,
      httpCode: error?.http_code,
    });
    res.status(500).json({ success: false, message: "Could not send message." });
  }
};

const getMessageImage = async (req, res) => {
  const { propertyId, messageId, attachmentIndex } = req.params;
  if (![propertyId, messageId].every(mongoose.isObjectIdOrHexString)) {
    return res.status(400).json({ success: false, message: "Invalid chat image." });
  }
  const index = Number(attachmentIndex);
  if (!Number.isInteger(index) || index < 0 || index > 3) {
    return res.status(404).json({ success: false, message: "Chat image not found." });
  }
  try {
    const message = await Message.findOne({
      _id: messageId,
      property: propertyId,
      $or: [{ sender: req.auth.userId }, { recipient: req.auth.userId }],
    }).select("property sender recipient attachments.mimeType attachments.size attachments.cloudinaryPublicId +attachments.encryptedData").lean();
    const attachment = message?.attachments?.[index];
    if (!attachment || !allowedImageTypes.has(attachment.mimeType)) {
      return res.status(404).json({ success: false, message: "Chat image not found." });
    }
    const encryptedData = attachment.cloudinaryPublicId
      ? await chatImageStorage.downloadEncrypted(attachment.cloudinaryPublicId)
      : Buffer.isBuffer(attachment.encryptedData)
        ? attachment.encryptedData
        : Buffer.from(attachment.encryptedData?.buffer || []);
    const image = readMessageImage(message, encryptedData);
    res.set({
      "Cache-Control": "private, no-store",
      "Content-Type": attachment.mimeType,
      "Content-Length": String(image.length),
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
    });
    return res.send(image);
  } catch (error) {
    console.error("Chat image retrieval failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load this chat image." });
  }
};

module.exports = { conversation, conversations, sendMessage, readConversation, acknowledgeDelivery, getMessageImage };
