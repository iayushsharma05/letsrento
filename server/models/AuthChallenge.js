const mongoose = require("mongoose");

const authChallengeSchema = new mongoose.Schema({
  provider: { type: String, enum: ["password", "google"], required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  googleId: String,
  email: { type: String, lowercase: true, trim: true },
  firstName: String,
  lastName: String,
  mobile: String,
  otpHash: String,
  otpExpiresAt: Date,
  otpAttempts: { type: Number, default: 0 },
  otpRequestedAt: Date,
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model("AuthChallenge", authChallengeSchema);
