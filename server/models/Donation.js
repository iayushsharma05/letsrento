const mongoose = require("mongoose");

const donationSchema = new mongoose.Schema({
  deal: { type: mongoose.Schema.Types.ObjectId, ref: "Deal", required: true },
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  donor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  paymentMethod: { type: String, enum: ["cashfree", "upi"], default: "cashfree" },
  cashfreeOrderId: { type: String, required: true, unique: true },
  paymentSessionId: { type: String },
  upiReference: { type: String, trim: true },
  utr: { type: String, trim: true, uppercase: true },
  utrSubmittedAt: Date,
  verifiedAt: Date,
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  rejectionReason: { type: String, trim: true, maxlength: 300 },
  amount: {
    type: Number,
    required: true,
    min: 1,
    max: 100000,
    validate: {
      validator: Number.isInteger,
      message: "Donation amount must be a whole rupee value.",
    },
  },
  status: {
    type: String,
    enum: ["creating", "pending", "pending_verification", "paid", "failed", "rejected"],
    default: "creating",
  },
  paidAt: Date,
}, { timestamps: true });

donationSchema.index({ deal: 1, donor: 1 }, { unique: true });
donationSchema.index(
  { utr: 1 },
  {
    unique: true,
    partialFilterExpression: { utr: { $type: "string", $gt: "" } },
    name: "unique_donation_utr",
  }
);

module.exports = mongoose.model("Donation", donationSchema);
