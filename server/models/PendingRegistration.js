const mongoose = require("mongoose");

const pendingRegistrationSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  challengeTokenHash: { type: String, required: true, unique: true },
  registrationType: { type: String, enum: ["manual", "google"], default: "manual" },
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  username: { type: String, lowercase: true, trim: true },
  phone: { type: String, trim: true },
  googleId: { type: String, unique: true, sparse: true },
  profilePicture: { type: String, trim: true },
  passwordHash: { type: String },
  otpDigest: { type: String },
  otpExpiresAt: { type: Date },
  emailVerifiedAt: Date,
  phoneVerifiedAt: Date,
  registrationTokenHash: String,
  registrationTokenExpiresAt: Date,
  consumedAt: Date,
  attempts: { type: Number, default: 0 },
  resendAfter: { type: Date, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model("PendingRegistration", pendingRegistrationSchema);
