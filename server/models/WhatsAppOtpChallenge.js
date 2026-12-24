const mongoose = require("mongoose");

const whatsappOtpChallengeSchema = new mongoose.Schema({
  challengeTokenHash: { type: String, required: true, unique: true },
  phone: { type: String, required: true },
  purpose: { type: String, enum: ["mobile_login", "registration", "account_verification", "google_registration", "google_phone_verification", "phone_change", "forgot_password"], required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  pendingRegistrationId: { type: mongoose.Schema.Types.ObjectId, ref: "PendingRegistration", default: null },
  verificationSessionId: { type: String, default: null },
  attempts: { type: Number, default: 0 },
  resendAfter: { type: Date, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  verifiedAt: Date,
  consumedAt: Date,
  resetTokenDigest: String,
  resetTokenExpiresAt: Date,
}, { timestamps: true });

whatsappOtpChallengeSchema.index({ phone: 1 }, { unique: true, name: "whatsapp_phone_unique" });

module.exports = mongoose.model("WhatsAppOtpChallenge", whatsappOtpChallengeSchema);
