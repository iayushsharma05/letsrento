const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Message = require("../models/Message");
const Property = require("../models/Property");
const notifyUser = require("../services/notification.service");
const getUserId = (req) => {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : req.cookies?.letsrento_session;
  if (!token) throw new Error("Unauthorized");
  return jwt.verify(token, process.env.JWT_SECRET).userId;
};
const conversation = async (req, res) => {
  try {
    const userId = getUserId(req); const property = await Property.findById(req.params.propertyId);
    if (!property) return res.status(404).json({ success: false, message: "Property not found." });
    const isOwner = property.owner.toString() === userId;
    const participant = req.query.participant;
    const filter = { property: property._id };
    if (isOwner && participant) filter.$or = [{ sender: participant, recipient: userId }, { sender: userId, recipient: participant }];
    else if (!isOwner) filter.$or = [{ sender: userId, recipient: property.owner }, { sender: property.owner, recipient: userId }];
    else filter._id = null;
    const messages = await Message.find(filter).populate("sender", "firstName lastName").sort({ createdAt: 1 });
    res.json({ success: true, property: { id: property._id, title: property.title, owner: property.owner }, messages });
  } catch (error) { res.status(401).json({ success: false, message: "Authentication is required." }); }
};
const conversations = async (req, res) => {
  try {
    const userId = getUserId(req);
    const messages = await Message.find({ $or: [{ sender: userId }, { recipient: userId }] })
      .populate("sender recipient", "firstName lastName")
      .populate("property", "title")
      .sort({ createdAt: -1 });
    const unique = new Map();
    messages.forEach((message) => { const other = message.sender._id.toString() === userId ? message.recipient : message.sender; const propertyId = message.property._id || message.property; const key = `${propertyId}-${other._id}`; if (!unique.has(key)) unique.set(key, { propertyId, propertyTitle: message.property.title, participant: other, lastMessage: message.text }); });
    res.json({ success: true, conversations: [...unique.values()] });
  } catch { res.status(401).json({ success: false, message: "Authentication is required." }); }
};
const sendMessage = async (req, res) => {
  try {
    const sender = getUserId(req); const property = await Property.findById(req.params.propertyId);
    if (!property || !req.body.text?.trim()) return res.status(400).json({ success: false, message: "A message is required." });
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
      if (!isConversationParticipant) {
        return res.status(403).json({ success: false, message: "You can only reply to a renter who contacted you about this property." });
      }
    }
    const message = await Message.create({ property: property._id, sender, recipient, text: req.body.text.trim() });
    await message.populate("sender", "firstName lastName");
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
  } catch (error) { res.status(401).json({ success: false, message: "Could not send message." }); }
};
module.exports = { conversation, conversations, sendMessage };
