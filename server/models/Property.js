const mongoose = require("mongoose");
const { randomBytes } = require("crypto");

const propertyAmenities = [
  "Wi-Fi",
  "Lift",
  "Parking",
  "Power backup",
  "24/7 security",
  "Furnished",
  "Semi-furnished",
  "Air conditioning",
  "Gym",
  "Swimming pool",
  "Pet friendly",
  "Washing machine",
  "Geyser",
  "Food available",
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

const pgRoomTypeSchema = new mongoose.Schema({
  sharingType: { type: String, enum: ["single", "double", "triple", "quadruple"], required: true },
  capacity: { type: Number, enum: [1, 2, 3, 4], required: true },
  totalRooms: { type: Number, min: 0, default: 0 },
  rent: { type: Number, min: 1, required: true },
  securityDeposit: { type: Number, min: 0, default: 0 },
  airConditioning: { type: Boolean, default: false },
  wifi: { type: Boolean, default: false },
  furnishing: { type: String, enum: ["Furnished", "Unfurnished"], default: "Unfurnished" },
  foodAvailable: { type: Boolean, default: false },
  additionalFacilities: { type: String, maxlength: 500, default: "" },
  photos: [{ type: String }],
}, { _id: false });

const pgBookingSchema = new mongoose.Schema({
  bookingId: { type: String, required: true },
  source: { type: String, enum: ["ONLINE", "OFFLINE"], required: true },
  status: { type: String, enum: ["active", "cancelled"], required: true },
  deal: { type: mongoose.Schema.Types.ObjectId, ref: "Deal" },
  renter: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  occupantName: { type: String, trim: true, maxlength: 120, default: "" },
  bedNumber: { type: Number, min: 1, required: true },
  createdAt: { type: Date, required: true },
  confirmedAt: { type: Date, required: true },
  cancelledAt: Date,
}, { _id: false });

const physicalRoomSchema = new mongoose.Schema({
  roomNumber: { type: String, required: true, trim: true },
  roomTypeId: { type: String, enum: ["single", "double", "triple", "quadruple"] },
  sharingType: { type: String, enum: ["single", "double", "triple", "quadruple"] },
  capacity: { type: Number, enum: [0, 1, 2, 3, 4], default: 0 },
  manualBlocked: { type: Boolean, default: false },
  blockedBeds: [{ type: Number, min: 1, max: 4 }],
  bookings: { type: [pgBookingSchema], default: [] },
});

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
  formattedAddress: { type: String, trim: true, maxlength: 1000, default: "" },
  googlePlaceId: { type: String, trim: true, maxlength: 255, default: "" },
  locationSharing: {
    type: String,
    enum: ["exact", "approximate", "hidden"],
    default: "approximate",
  },
  isAvailable: { type: Boolean, default: true },
  bookingStatus: { type: String, enum: ["booked", "booked_offline"] },
  propertyType: { type: String, enum: ["Home","PG","Flat","Independent House","Apartment","Hostel","Private Room","Shared Room","Studio Apartment","Villa"], default: "Flat" },
  roomCapacities: { type: [roomCapacitySchema], default: [] },
  sharingRates: { type: [sharingRateSchema], default: [] },
  roomTypes: { type: [pgRoomTypeSchema], default: [] },
  physicalRooms: { type: [physicalRoomSchema], default: [] },
  pgInventoryMode: { type: String, enum: ["dynamic", "per_type"] },
  pgTotalRooms: { type: Number, min: 1 },
  inventoryRevision: { type: Number, min: 0, default: 0 },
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
  ratingAverage: { type: Number, default: 0, min: 0, max: 5 },
  ratingCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

propertySchema.pre("validate", function generatePropertyId() {
  if (!this.propertyId) this.propertyId = `LR-${randomBytes(8).toString("hex").toUpperCase()}`;
  if (this.propertyType === "PG") {
    if (this.roomTypes.length || this.physicalRooms.length) {
      if (!this.roomTypes.length || !this.physicalRooms.length) {
        this.invalidate("physicalRooms", "PG listings need room types and their physical rooms.");
      }
      const roomTypeIds = this.roomTypes.map((roomType) => roomType.sharingType);
      const roomNumbers = this.physicalRooms.map((room) => String(room.roomNumber).trim());
      if (new Set(roomTypeIds).size !== roomTypeIds.length) this.invalidate("roomTypes", "Each PG sharing type can only be listed once.");
      if (new Set(roomNumbers).size !== roomNumbers.length) this.invalidate("physicalRooms", "PG room numbers must be unique within the property.");
      if (this.pgInventoryMode === "dynamic") {
        if (!Number.isInteger(this.pgTotalRooms) || this.pgTotalRooms !== this.physicalRooms.length) {
          this.invalidate("pgTotalRooms", "Total PG room count must match the room inventory.");
        }
        if (roomTypeIds.length !== 4 || this.roomTypes.some((roomType) =>
          roomType.capacity !== ({ single: 1, double: 2, triple: 3, quadruple: 4 })[roomType.sharingType]
        )) {
          this.invalidate("roomTypes", "Dynamic PG inventory needs valid rents for all four sharing types.");
        }
        if (this.physicalRooms.some((room) => (
          !room.sharingType && (room.capacity !== 0 || room.bookings.some((booking) => booking.status === "active"))
        ) || (
          room.sharingType && (
            room.roomTypeId !== room.sharingType
            || room.capacity !== ({ single: 1, double: 2, triple: 3, quadruple: 4 })[room.sharingType]
          )
        ))) {
          this.invalidate("physicalRooms", "Unassigned rooms must have no active occupants; assigned room capacity must match its sharing type.");
        }
      } else {
        for (const roomType of this.roomTypes) {
          const typeRooms = this.physicalRooms.filter((room) => room.roomTypeId === roomType.sharingType);
          if (typeRooms.length !== roomType.totalRooms || typeRooms.some((room) => room.capacity !== roomType.capacity)) {
            this.invalidate("physicalRooms", `Room inventory does not match the ${roomType.sharingType} sharing type.`);
          }
        }
      }
      if (this.physicalRooms.some((room) => room.bookings.filter((booking) => booking.status === "active").length > room.capacity)) {
        this.invalidate("physicalRooms", "A PG room cannot have more active bookings than its capacity.");
      }
      if (this.physicalRooms.some((room) => {
        const activeBedNumbers = room.bookings.filter((booking) => booking.status === "active").map((booking) => booking.bedNumber);
        return activeBedNumbers.some((bedNumber) => bedNumber < 1 || bedNumber > room.capacity)
          || new Set(activeBedNumbers).size !== activeBedNumbers.length;
      })) {
        this.invalidate("physicalRooms", "Active bookings must use unique bed numbers within each room.");
      }
    } else if (this.roomCapacities.length || this.sharingRates.length) {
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
