const mongoose = require("mongoose");
const Message = require("../models/Message");
const Property = require("../models/Property");
const Deal = require("../models/Deal");
const User = require("../models/User");
const Notification = require("../models/Notification");
const notifyUser = require("../services/notification.service");
const { publishUpdate } = require("../services/live.service");

const conversation = async (req, res) => {
  try {
    const { userId } = req.auth;
    const property = await Property.findById(req.params.propertyId).select("title owner images").lean();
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
    if (Number.isFinite(after)) filter.createdAt = { $gte: new Date(after) };
    const messages = other
      ? await Message.find(filter).select("text sender createdAt").sort({ createdAt: 1, _id: 1 }).lean()
      : [];
    const canIdentify = other && !Number.isFinite(after) && (!isOwner || messages.length ||
      await Deal.exists({ property: property._id, renter: other }));
    const participant = canIdentify
      ? await User.findById(other).select("firstName lastName profilePicture").lean()
      : undefined;
    res.json({
      success: true,
      property: { id: property._id, title: property.title, owner: property.owner, image: property.images?.[0] },
      participant, messages,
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
          lastMessage: { $first: "$text" }, updatedAt: { $first: "$createdAt" }, sender: { $first: "$sender" },
        } },
        { $sort: { updatedAt: -1 } },
      ]),
      Notification.aggregate([
        { $match: { recipient: userId, type: "message_received", readAt: { $exists: false } } },
        { $group: { _id: { property: "$property", other: "$actor" }, count: { $sum: 1 } } },
      ]),
    ]);
    const [people, properties] = await Promise.all([
      User.find({ _id: { $in: latest.map((row) => row._id.other) } }).select("firstName lastName profilePicture").lean(),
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
      threads.push({
        propertyId: property._id, propertyTitle: property.title, participant,
        isOwner: property.owner.equals(userId), sentByMe: row.sender.equals(userId),
        lastMessage: row.lastMessage, updatedAt: row.updatedAt, unread: counts.get(key(row._id)) || 0,
      });
    }
    res.json({ success: true, conversations: threads });
  } catch {
    res.status(500).json({ success: false, message: "Could not load your inbox." });
  }
};

const readConversation = async (req, res) => {
  if (![req.body?.participant, req.params.propertyId].every((id) => mongoose.isObjectIdOrHexString(id))) {
    return res.status(400).json({ message: "Invalid conversation." });
  }
  try {
    const result = await Notification.updateMany({
      recipient: req.auth.userId, actor: req.body.participant, property: req.params.propertyId,
      type: "message_received", readAt: { $exists: false },
    }, { $set: { readAt: new Date() } });
    if (result.modifiedCount) publishUpdate(req.auth.userId, "read");
    return res.json({ updated: result.modifiedCount });
  } catch {
    return res.status(400).json({ message: "Could not update read status." });
  }
};

const sendMessage = async (req, res) => {
  try {
    const sender = req.auth.userId;
    const property = await Property.findById(req.params.propertyId).select("owner");
    if (!property || typeof req.body.text !== "string" || !req.body.text.trim() || req.body.text.trim().length > 1000) return res.status(400).json({ success: false, message: "A message is required." });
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
    const message = await Message.create({ property: property._id, sender, recipient, text: req.body.text.trim() });
    publishUpdate(sender, "sent");
    const notificationCreated = await notifyUser({
      recipient,
      actor: sender,
      property: property._id,
      type: "message_received",
      text: "You received a new message.",
    });
    res.status(201).json({
      success: true,
      message,
      notificationWarning: notificationCreated ? undefined : "The message was sent, but its notification could not be created.",
    });
  } catch (error) { res.status(500).json({ success: false, message: "Could not send message." }); }
};
module.exports = { conversation, conversations, sendMessage, readConversation };
