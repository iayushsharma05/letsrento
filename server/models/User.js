const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      trim: true,
    },

    lastName: {
      type: String,
      trim: true,
    },

    username: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },

    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },

    phone: {
      type: String,
      required: true,
      unique: true,
    },

    mobile: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },
    googleId: { type: String, unique: true, sparse: true, trim: true },

    mobileVerified: {
      type: Boolean,
      default: false,
    },
    gender: { type: String, enum: ["Male","Female","Non-binary","Prefer not to say",""], default: "" },
    city: { type: String, trim: true, default: "" },
    profilePicture: { type: String, trim: true, maxlength: 2048 },
    profileComplete: { type: Boolean, default: false },

    otpHash: String,
    otpExpiresAt: Date,
    otpAttempts: { type: Number, default: 0 },
    otpBlockedUntil: Date,
    otpResendAt: Date,
    otpPurpose: { type: String, enum: ["login", "reset"], default: "login" },
    refreshTokenHash: String,

    password: {
      type: String,
    },

    role: {
      type: String,
      enum: ["tenant", "owner", "admin", "buyer", "seller"],
      default: null,
    },
    activeRole: {
      type: String,
      enum: ["tenant", "owner"],
      default: null,
    },
    roles: {
      type: [String],
      enum: ["tenant", "owner"],
      default: [],
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    resetOtp: String,
    resetOtpExpires: Date,
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("User", userSchema);
