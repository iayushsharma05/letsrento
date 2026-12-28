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

const roomOptionSchema = new mongoose.Schema({
  sharing: { type: String, enum: ["single", "double", "triple", "quadruple"], required: true },
  totalRooms: { type: Number, min: 0, required: true },
  availableRooms: { type: Number, min: 0, required: true },
  rent: { type: Number, min: 1, required: true },
}, { _id: false });

const partialOccupancySchema = new mongoose.Schema({
  sharing: { type: String, enum: ["single", "double", "triple", "quadruple"], required: true },
  occupants: { type: Number, min: 1, max: 3, required: true },
}, { _id: false });

const roomCapacitySchema = new mongoose.Schema({
  capacity: { type: Number, enum: [3, 4], required: true },
  totalRooms: { type: Number, min: 0, required: true },
  availableRooms: { type: Number, min: 0, required: true },
  emptyRooms: { type: Number, min: 0 },
  partialOccupancies: { type: [partialOccupancySchema], default: [] },
}, { _id: false });

const sharingRateSchema = new mongoose.Schema({
  sharing: { type: String, enum: ["single", "double", "triple", "quadruple"], required: true },
  rent: { type: Number, min: 1, required: true },
}, { _id: false });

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
  roomCapacities: { type: [roomCapacitySchema], default: [] },
  sharingRates: { type: [sharingRateSchema], default: [] },
  // Retained for PG listings created before room-capacity inventory was introduced.
  roomOptions: { type: [roomOptionSchema], default: [] },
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
  if (this.propertyType === "PG") {
    if (this.roomCapacities.length || this.sharingRates.length) {
      if (!this.roomCapacities.length || this.sharingRates.length !== 4) {
        this.invalidate("roomCapacities", "PG listings need room capacities and all four sharing rents.");
      }
      const roomCapacities = this.roomCapacities.map((room) => room.capacity);
      const sharingRates = this.sharingRates.map((option) => option.sharing);
      if (new Set(roomCapacities).size !== roomCapacities.length) this.invalidate("roomCapacities", "Each PG room capacity can only be listed once.");
      if (new Set(sharingRates).size !== sharingRates.length) this.invalidate("sharingRates", "Each PG sharing rent can only be listed once.");
      if (this.roomCapacities.some((room) => room.availableRooms > room.totalRooms)) {
        this.invalidate("roomCapacities", "Available rooms cannot exceed the total rooms.");
      }
      if (this.roomCapacities.some((room) =>
        room.emptyRooms != null && (
          room.emptyRooms > room.availableRooms
          || room.availableRooms - room.emptyRooms !== room.partialOccupancies.length
        ))) {
        this.invalidate("roomCapacities", "Room availability does not match the sharing groups in progress.");
      }
    } else if (!this.roomOptions.length || !this.roomOptions.some((option) => option.totalRooms > 0)) {
      this.invalidate("roomOptions", "Add at least one PG room or PG sharing option.");
    }
  }
});

propertySchema.index({ location: "2dsphere" });

module.exports = mongoose.model("Property", propertySchema);
