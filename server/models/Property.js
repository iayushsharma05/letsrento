const mongoose = require("mongoose");
const { randomBytes } = require("crypto");

const propertyAmenities = [
  "Wi-Fi",
  "Lift",
  "Parking",
  "Power backup",
  "24/7 security",
  "Furnished",
  "Air conditioning",
  "Gym",
  "Swimming pool",
  "Pet friendly",
  "Washing machine",
  "Geyser",
];

const propertySchema = new mongoose.Schema({
  propertyId: { type: String, unique: true, sparse: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, required: true, trim: true },
  city: { type: String, required: true, trim: true },
  address: { type: String, required: true, trim: true },
  rent: { type: Number, required: true, min: 0 },
  bedrooms: { type: Number, required: true, min: 0 },
  bathrooms: { type: Number, required: true, min: 0 },
  description: { type: String, required: true, trim: true },
  amenities: [{ type: String, enum: propertyAmenities, trim: true }],
  images: [{ type: String }],
  location: {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: { type: [Number], default: undefined },
  },
  isAvailable: { type: Boolean, default: true },
  bookingStatus: { type: String, enum: ["booked", "booked_offline"] },
  propertyType: { type: String, enum: ["Home","PG","Flat","Independent House","Apartment","Hostel","Private Room","Shared Room","Studio Apartment","Villa"], default: "Flat" },
  configuration: { type: String, enum: ["1RK","1BHK","2BHK","3BHK","4BHK"] },
  status: { type: String, enum: ["draft","pending","approved","rejected","archived"], default: "approved" },
  locality: { type: String, trim: true },
  pinCode: { type: String, trim: true },
  securityDeposit: { type: Number, default: 0, min: 0 },
  maintenanceCharges: { type: Number, default: 0, min: 0 },
  furnishing: { type: String, enum: ["Fully furnished","Semi-furnished","Unfurnished"], default: "Unfurnished" },
  availableFrom: Date,
  views: { type: Number, default: 0 },
  savedCount: { type: Number, default: 0 },
}, { timestamps: true });

propertySchema.pre("validate", function generatePropertyId() {
  if (!this.propertyId) this.propertyId = `LR-${randomBytes(8).toString("hex").toUpperCase()}`;
});

propertySchema.index({ location: "2dsphere" });

module.exports = mongoose.model("Property", propertySchema);
