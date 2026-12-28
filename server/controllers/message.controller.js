const mongoose = require("mongoose");
const Message = require("../models/Message");
const Property = require("../models/Property");
const Deal = require("../models/Deal");
const User = require("../models/User");
const Notification = require("../models/Notification");
const notifyUser = require("../services/notification.service");
const { publishUpdate } = require("../services/live.service");
const { messageEncryptionConfigured, encryptMessage, readMessageText } = require("../services/messageEncryption");

function publicMessage(message, text) {
  const { _id, sender, createdAt, updatedAt, deliveredAt, seenAt } = message;
  return { _id, sender, text, createdAt, updatedAt, deliveredAt, seenAt };
}

function preview(message) {
  try {
    return readMessageText(message);
  } catch {
    // One damaged message must not prevent the user from opening other threads.
    return "Message unavailable";
  }
}

const conversation = async (req, res) => {
  try {
    const { userId } = req.auth;
    const property = await Property.findById(req.params.propertyId)
      .select("title owner images propertyType roomCapacities sharingRates roomOptions")
      .lean();
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    const isOwner = String(property.owner) === userId;
    const other = isOwner ? req.query.participant : property.owner;
    if (other && !mongoose.isObjectIdOrHexString(other)) {
      return res.status(400).json({ success: false, message: "Invalid participant." });
    }
    const filter = {
      property: property._id,
      $or: [{ sender: other, recipient: userId }, { sender: userId, recipient: other }],
    };
    const after = Date.parse(req.query.after);
    // A receipt can change a message sent before the last one in the thread.
    if (Number.isFinite(after)) filter.updatedAt = { $gte: new Date(after) };
    const messages = other
      ? await Message.find(filter)
        .select("text encryptedText property sender recipient createdAt updatedAt deliveredAt seenAt")
        .sort({ createdAt: 1, _id: 1 }).lean()
      : [];
    const canIdentify = other && !Number.isFinite(after) && (!isOwner || messages.length ||
      await Deal.exists({ property: property._id, renter: other }));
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
      },
      participant, messages: messages.map((message) => publicMessage(message, readMessageText(message))),
    });
  } catch {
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

const sendMessage = async (req, res) => {
  if (!messageEncryptionConfigured()) {
    return res.status(503).json({ success: false, message: "Chat encryption is unavailable. Please try again later." });
  }
  try {
    const sender = req.auth.userId;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 1000) {
      return res.status(400).json({ success: false, message: "Enter a message of up to 1,000 characters." });
    }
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
    const message = await Message.create({ ...fields, encryptedText: encryptMessage(fields, text) });
    publishUpdate(sender, "sent");
    const notificationCreated = await notifyUser({
      recipient,
      actor: sender,
      property: property._id,
      messageId: message._id,
      type: "message_received",
      text: "You received a new message.",
    });
    res.status(201).json({
      success: true,
      message: { ...publicMessage(message, text), recipient: message.recipient, property: message.property },
      notificationWarning: notificationCreated ? undefined : "The message was sent, but its notification could not be created.",
    });
  } catch (error) { res.status(500).json({ success: false, message: "Could not send message." }); }
};
module.exports = { conversation, conversations, sendMessage, readConversation, acknowledgeDelivery };
