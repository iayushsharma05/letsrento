const mongoose = require("mongoose");
const dealSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  renter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  ownerAccepted: { type: Boolean, default: false },
  renterAccepted: { type: Boolean, default: false },
  status: { type: String, enum: ["pending", "accepted", "rejected", "confirmed"], default: "pending" },
  offerAmount: { type: Number, min: 0 },
  sharingType: { type: String, enum: ["single", "double", "triple", "quadruple"] },
  roomCapacity: { type: Number, enum: [3, 4] },
  roomsRequested: { type: Number, min: 1 },
  inventoryMode: { type: String, enum: ["shared_slot"] },
  moveInDate: Date,
  offerNote: { type: String, maxlength: 500 },
  offerCreatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });
dealSchema.index({ property: 1, renter: 1 }, { unique: true });
module.exports = mongoose.model("Deal", dealSchema);
