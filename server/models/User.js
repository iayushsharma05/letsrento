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
      unique: true,
      sparse: true,
      trim: true,
    },

    mobile: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },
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

module.exports = mongoose.model("User", userSchema);
