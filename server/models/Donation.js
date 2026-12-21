const mongoose = require("mongoose");

const donationSchema = new mongoose.Schema({
  deal: { type: mongoose.Schema.Types.ObjectId, ref: "Deal", required: true },
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  donor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  cashfreeOrderId: { type: String, required: true, unique: true },
  paymentSessionId: { type: String },
  amount: { type: Number, required: true, enum: [500, 1000, 1500, 2000] },
  status: { type: String, enum: ["creating", "pending", "paid", "failed"], default: "creating" },
  paidAt: Date,
}, { timestamps: true });

donationSchema.index({ deal: 1, donor: 1 }, { unique: true });

module.exports = mongoose.model("Donation", donationSchema);
