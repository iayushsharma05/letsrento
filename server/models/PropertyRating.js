const mongoose = require("mongoose");

const propertyRatingSchema = new mongoose.Schema({
  property: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Property",
    required: true,
    index: true,
  },
  tenant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  rating: {
    type: Number,
    required: true,
    min: 1,
    max: 5,
    validate: {
      validator: Number.isInteger,
      message: "Rating must be a whole number between 1 and 5.",
    },
  },
  comment: {
    type: String,
    trim: true,
    maxlength: 400,
    default: "",
  },
}, { timestamps: true });

propertyRatingSchema.index({ property: 1, tenant: 1 }, { unique: true });

module.exports = mongoose.model("PropertyRating", propertyRatingSchema);
