const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property" },
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: "Message" },
  type: {
    type: String,
    enum: [
      "message_received",
      "offer_received",
      "offer_accepted",
      "offer_rejected",
      "deal_confirmed",
      "property_updated",
      "property_booked",
      "property_relisted",
      "donation_received",
      "account_security",
    ],
    required: true,
  },
  text: { type: String, trim: true, maxlength: 240, required: true },
  readAt: Date,
}, { timestamps: true });

notificationSchema.index({ recipient: 1, createdAt: -1 });

notificationSchema.index({ recipient: 1, type: 1, readAt: 1, property: 1, actor: 1 });
module.exports = mongoose.model("Notification", notificationSchema);
