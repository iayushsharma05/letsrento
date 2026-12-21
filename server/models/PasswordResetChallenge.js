const mongoose = require("mongoose");

const passwordResetChallengeSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  challengeTokenHash: { type: String, required: true, unique: true },
  otpDigest: { type: String, required: true },
  otpExpiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  resendAfter: { type: Date, required: true },
  resetTokenDigest: String,
  resetTokenExpiresAt: Date,
  verifiedAt: Date,
  consumedAt: Date,
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model("PasswordResetChallenge", passwordResetChallengeSchema);
