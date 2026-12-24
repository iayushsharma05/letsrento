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
      trim: true,
    },

    mobile: {
      type: String,
      trim: true,
    },
    isPhoneVerified: { type: Boolean, default: false },
    phoneVerificationDeferred: { type: Boolean, default: false },
    phoneVerifiedAt: { type: Date, default: null },
    legacyProfilePhone: { type: String, trim: true, select: false },
    whatsappPhone: { type: String, trim: true },
    whatsappPhoneVerifiedAt: { type: Date, default: null },
    googleId: { type: String, unique: true, sparse: true, trim: true },
    authenticationProviders: [{ type: String }],
    gender: { type: String, enum: ["Male","Female","Non-binary","Prefer not to say",""], default: "" },
    city: { type: String, trim: true, default: "" },
    profilePicture: { type: String, trim: true, maxlength: 2048 },
    profileComplete: { type: Boolean, default: false },

    refreshTokenHash: String,
    sessionVersion: { type: Number, default: 0 },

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

  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

userSchema.index(
  { phone: 1 },
  {
    unique: true,
    partialFilterExpression: { isPhoneVerified: true },
    name: "verified_phone_unique",
  }
);

module.exports = mongoose.model("User", userSchema);
