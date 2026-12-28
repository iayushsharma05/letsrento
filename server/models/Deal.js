const mongoose = require("mongoose");
const dealSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  renter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  ownerAccepted: { type: Boolean, default: false },
  renterAccepted: { type: Boolean, default: false },
  status: { type: String, enum: ["pending", "accepted", "rejected", "confirmed", "cancelled"], default: "pending" },
  offerAmount: { type: Number, min: 0 },
  securityDeposit: { type: Number, min: 0, default: 0 },
  sharingType: { type: String, enum: ["single", "double", "triple", "quadruple"] },
  roomTypeId: { type: String, enum: ["single", "double", "triple", "quadruple"] },
  roomNumber: { type: String },
  bedNumber: { type: Number, min: 1 },
  pgBookingId: { type: String },
  bookingSource: { type: String, enum: ["ONLINE", "OFFLINE"] },
  confirmedAt: Date,
  cancelledAt: Date,
  roomCapacity: { type: Number, enum: [1, 2, 3, 4] },
  roomsRequested: { type: Number, min: 1 },
  inventoryMode: { type: String, enum: ["shared_slot", "physical_room"] },
  moveInDate: Date,
  offerNote: { type: String, maxlength: 500 },
  offerCreatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });
dealSchema.index({ property: 1, renter: 1 }, { unique: true });
module.exports = mongoose.model("Deal", dealSchema);
