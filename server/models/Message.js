const mongoose = require("mongoose");
const messageSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true, trim: true, maxlength: 1000 },
  deliveredAt: Date,
  seenAt: Date,
}, { timestamps: true });
messageSchema.index({ property: 1, createdAt: 1 });
messageSchema.index({ sender: 1, createdAt: -1, _id: -1 });
messageSchema.index({ recipient: 1, createdAt: -1, _id: -1 });
messageSchema.index({ recipient: 1, deliveredAt: 1, _id: -1 });
module.exports = mongoose.model("Message", messageSchema);
