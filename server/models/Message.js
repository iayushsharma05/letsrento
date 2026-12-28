const mongoose = require("mongoose");
const attachmentSchema = new mongoose.Schema({
  encryptedData: { type: Buffer, required() { return !this.cloudinaryPublicId; }, select: false },
  cloudinaryPublicId: { type: String, required() { return !this.encryptedData; }, select: false },
  mimeType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  size: { type: Number, min: 1, max: 3 * 1024 * 1024, required: true },
}, { _id: false });

const messageSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  encryptedText: { type: String, required: true, select: false },
  kind: { type: String, enum: ["text", "image"], default: "text" },
  attachments: { type: [attachmentSchema], default: [] },
  deliveredAt: Date,
  seenAt: Date,
}, { timestamps: true });
messageSchema.index({ property: 1, createdAt: 1 });
messageSchema.index({ sender: 1, createdAt: -1, _id: -1 });
messageSchema.index({ recipient: 1, createdAt: -1, _id: -1 });
messageSchema.index({ recipient: 1, deliveredAt: 1, _id: -1 });
module.exports = mongoose.model("Message", messageSchema);
