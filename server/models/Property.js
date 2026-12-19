const mongoose = require("mongoose");

const propertySchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, required: true, trim: true },
  city: { type: String, required: true, trim: true },
  address: { type: String, required: true, trim: true },
  rent: { type: Number, required: true, min: 0 },
  bedrooms: { type: Number, required: true, min: 0 },
  bathrooms: { type: Number, required: true, min: 0 },
  description: { type: String, required: true, trim: true },
  images: [{ type: String }],
  location: {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: { type: [Number], default: undefined },
  },
  isAvailable: { type: Boolean, default: true },
  propertyType: { type: String, enum: ["Independent House","Apartment","Flat","PG","Hostel","Private Room","Shared Room","Studio Apartment","Villa"], default: "Apartment" },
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

propertySchema.index({ location: "2dsphere" });

module.exports = mongoose.model("Property", propertySchema);
