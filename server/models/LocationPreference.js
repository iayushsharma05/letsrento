const mongoose = require("mongoose");

const destinationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: [
      "office", "college", "friend_pg", "gym", "hospital", "temple",
      "grocery", "railway", "metro", "bus", "restaurant", "tea",
      "pharmacy", "custom",
    ],
    required: true,
  },
  label: { type: String, trim: true, maxlength: 100, default: "" },
  placeName: { type: String, trim: true, maxlength: 200, required: true },
  placeId: { type: String, trim: true, maxlength: 255, default: "" },
  location: {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: { type: [Number], required: true },
  },
  frequency: {
    type: String,
    enum: ["daily", "every_2_3_days", "weekly", "occasionally"],
    required: true,
  },
  travelMode: {
    type: String,
    enum: ["walking", "bike", "car", "public_transport"],
    required: true,
  },
  maxTravelTimeMinutes: { type: Number, min: 1, max: 360, required: true },
  importance: {
    type: String,
    enum: ["essential", "preferred", "optional"],
    required: true,
  },
}, { _id: true });

const locationPreferenceSchema = new mongoose.Schema({
  tenant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  consentSavedLocations: { type: Boolean, required: true, default: true },
  destinations: { type: [destinationSchema], default: [] },
  weights: {
    commute: { type: Number, min: 0, max: 100, default: 30 },
    nearbyFacilities: { type: Number, min: 0, max: 100, default: 25 },
    rent: { type: Number, min: 0, max: 100, default: 25 },
    availability: { type: Number, min: 0, max: 100, default: 10 },
    amenities: { type: Number, min: 0, max: 100, default: 10 },
  },
  budget: { type: Number, min: 0, default: null },
  workingDaysPerMonth: { type: Number, min: 1, max: 31, default: 26 },
  returnJourney: { type: Boolean, default: true },
  costPerJourney: { type: Number, min: 0, default: null },
  desiredPropertyTypes: { type: [String], enum: ["PG", "Flat", "Home", "Hostel", "Private Room", "Shared Room", "Studio Apartment", "Apartment", "Independent House", "Villa"], default: ["PG"] },
  desiredSharingTypes: { type: [String], enum: ["single", "double", "triple", "quadruple"], default: [] },
  requiredAmenities: { type: [String], default: [] },
  preferredAmenities: { type: [String], default: [] },
}, { timestamps: true });

locationPreferenceSchema.index({ "destinations.location": "2dsphere" });

module.exports = mongoose.model("LocationPreference", locationPreferenceSchema);
