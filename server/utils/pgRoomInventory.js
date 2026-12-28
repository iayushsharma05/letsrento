const { ObjectId } = require("mongoose").Types;

const sharingCapacities = { single: 1, double: 2, triple: 3, quadruple: 4 };
const sharingTypes = Object.keys(sharingCapacities);

function parseRoomTypes(input) {
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      throw new Error("Enter valid PG room types.");
    }
  }
  if (!Array.isArray(input)) throw new Error("Enter valid PG room types.");

  const seen = new Set();
  const types = input.map((item) => {
    const sharingType = item?.sharingType;
    if (!sharingTypes.includes(sharingType) || seen.has(sharingType)) {
      throw new Error("Choose each PG sharing type only once.");
    }
    seen.add(sharingType);
    const capacity = sharingCapacities[sharingType];
    const totalRooms = Number(item.totalRooms);
    const rent = Number(item.rent);
    const securityDeposit = Number(item.securityDeposit || 0);
    if (!Number.isInteger(totalRooms) || totalRooms < 0) {
      throw new Error("Enter a whole number of rooms for each PG sharing type.");
    }
    if (totalRooms > 0 && (!Number.isFinite(rent) || rent < 1)) {
      throw new Error("Enter a monthly rent for every PG sharing type with rooms.");
    }
    if (!Number.isFinite(securityDeposit) || securityDeposit < 0) {
      throw new Error("Enter a valid security deposit for each PG sharing type.");
    }
    return {
      sharingType,
      capacity,
      totalRooms,
      rent,
      securityDeposit,
      airConditioning: Boolean(item.airConditioning),
      wifi: Boolean(item.wifi),
      furnishing: ["Furnished", "Unfurnished"].includes(item.furnishing) ? item.furnishing : "Unfurnished",
      foodAvailable: Boolean(item.foodAvailable),
      additionalFacilities: String(item.additionalFacilities || "").trim().slice(0, 500),
      photos: Array.isArray(item.photos) ? item.photos.filter((photo) => typeof photo === "string").slice(0, 5) : [],
    };
  }).filter((item) => item.totalRooms > 0);
  if (!types.length) throw new Error("Add at least one PG room type with rooms.");
  return types;
}

function activeBookingCount(room) {
  return (room.bookings || []).filter((booking) => booking.status === "active").length;
}

function syncPhysicalRooms(roomTypes, currentRooms = []) {
  const rooms = [];
  const retainedNumbers = new Set();
  const nextTypeIds = new Set(roomTypes.map((type) => type.sharingType));
  for (const currentRoom of currentRooms) {
    if ((currentRoom.bookings || []).length > 0 && !nextTypeIds.has(currentRoom.roomTypeId)) {
      throw new Error(`Room ${currentRoom.roomNumber} has booking history and cannot be removed.`);
    }
  }
  let nextRoomNumber = 101;
  for (const room of currentRooms) {
    const numeric = Number(room.roomNumber);
    if (Number.isInteger(numeric) && numeric >= nextRoomNumber) nextRoomNumber = numeric + 1;
    retainedNumbers.add(String(room.roomNumber));
  }

  for (const type of roomTypes) {
    const existing = currentRooms.filter((room) => room.roomTypeId === type.sharingType);
    const roomsWithHistory = existing.filter((room) => (room.bookings || []).length > 0);
    if (type.totalRooms < roomsWithHistory.length) {
      throw new Error(`The ${type.sharingType} room count cannot be lower than its ${roomsWithHistory.length} room(s) with booking history.`);
    }
    const keep = [...roomsWithHistory, ...existing.filter((room) => (room.bookings || []).length === 0)
      .slice(0, type.totalRooms - roomsWithHistory.length)];
    for (const room of keep) {
      rooms.push({
        ...room,
        roomTypeId: type.sharingType,
        sharingType: type.sharingType,
        capacity: type.capacity,
        bookings: room.bookings || [],
      });
    }
    while (rooms.filter((room) => room.roomTypeId === type.sharingType).length < type.totalRooms) {
      while (retainedNumbers.has(String(nextRoomNumber))) nextRoomNumber += 1;
      const roomNumber = String(nextRoomNumber++);
      retainedNumbers.add(roomNumber);
      rooms.push({
        roomNumber,
        roomTypeId: type.sharingType,
        sharingType: type.sharingType,
        capacity: type.capacity,
        bookings: [],
      });
    }
  }

  const duplicateNumbers = rooms.map((room) => String(room.roomNumber));
  if (new Set(duplicateNumbers).size !== duplicateNumbers.length) {
    throw new Error("PG room numbers must be unique within the property.");
  }
  return rooms;
}

function roomTypeSummary(roomTypes, rooms) {
  return roomTypes.map((type) => {
    const matchingRooms = rooms.filter((room) => room.roomTypeId === type.sharingType);
    let availableBeds = 0;
    let onlineBookedBeds = 0;
    let offlineBookedBeds = 0;
    let fullyOccupiedRooms = 0;
    let partiallyOccupiedRooms = 0;
    let emptyRooms = 0;
    for (const room of matchingRooms) {
      const bookings = (room.bookings || []).filter((booking) => booking.status === "active");
      const remaining = Math.max(0, room.capacity - bookings.length);
      availableBeds += remaining;
      onlineBookedBeds += bookings.filter((booking) => booking.source === "ONLINE").length;
      offlineBookedBeds += bookings.filter((booking) => booking.source === "OFFLINE").length;
      if (remaining === 0) fullyOccupiedRooms += 1;
      else if (bookings.length) partiallyOccupiedRooms += 1;
      else emptyRooms += 1;
    }
    return {
      ...type,
      totalRooms: matchingRooms.length,
      totalBeds: matchingRooms.reduce((total, room) => total + room.capacity, 0),
      availableBeds,
      onlineBookedBeds,
      offlineBookedBeds,
      fullyOccupiedRooms,
      partiallyOccupiedRooms,
      emptyRooms,
    };
  });
}

function availableRoomNumbers(property, sharingType) {
  return (property.physicalRooms || [])
    .filter((room) => room.sharingType === sharingType && activeBookingCount(room) < room.capacity)
    .sort((left, right) => activeBookingCount(right) - activeBookingCount(left)
      || String(left.roomNumber).localeCompare(String(right.roomNumber), undefined, { numeric: true }))
    .map((room) => String(room.roomNumber));
}

function availableBedSlots(property, sharingType) {
  return (property.physicalRooms || [])
    .filter((room) => room.sharingType === sharingType && activeBookingCount(room) < room.capacity)
    .sort((left, right) => activeBookingCount(right) - activeBookingCount(left)
      || String(left.roomNumber).localeCompare(String(right.roomNumber), undefined, { numeric: true }))
    .flatMap((room) => {
      const occupiedBeds = new Set((room.bookings || [])
        .filter((booking) => booking.status === "active")
        .map((booking) => Number(booking.bedNumber)));
      return Array.from({ length: room.capacity }, (_, index) => index + 1)
        .filter((bedNumber) => !occupiedBeds.has(bedNumber))
        .map((bedNumber) => ({ roomNumber: String(room.roomNumber), bedNumber }));
    });
}

function bookingCondition(roomNumber, bookingId, sharingType, bedNumber) {
  const selectedRoom = {
    $arrayElemAt: [
      {
        $filter: {
          input: { $ifNull: ["$physicalRooms", []] },
          as: "room",
          cond: { $eq: ["$$room.roomNumber", String(roomNumber)] },
        },
      },
      0,
    ],
  };
  return {
    $expr: {
      $let: {
        vars: { selectedRoom },
        in: {
          $and: [
            {
              $lt: [
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$$selectedRoom.bookings", []] },
                      as: "booking",
                      cond: { $eq: ["$$booking.status", "active"] },
                    },
                  },
                },
                { $ifNull: ["$$selectedRoom.capacity", 0] },
              ],
            },
            ...(sharingType ? [{ $eq: ["$$selectedRoom.sharingType", sharingType] }] : []),
            ...(bedNumber ? [{
              $eq: [
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$$selectedRoom.bookings", []] },
                      as: "booking",
                      cond: {
                        $and: [
                          { $eq: ["$$booking.bedNumber", Number(bedNumber)] },
                          { $eq: ["$$booking.status", "active"] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            }] : []),
            {
              $eq: [
                {
                  $sum: {
                    $map: {
                      input: { $ifNull: ["$physicalRooms", []] },
                      as: "room",
                      in: {
                        $size: {
                          $filter: {
                            input: { $ifNull: ["$$room.bookings", []] },
                            as: "booking",
                            cond: { $eq: ["$$booking.bookingId", String(bookingId)] },
                          },
                        },
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
    },
  };
}

function freeBedsExpression() {
  return {
    $sum: {
      $map: {
        input: { $ifNull: ["$physicalRooms", []] },
        as: "room",
        in: {
          $max: [
            0,
            {
              $subtract: [
                "$$room.capacity",
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$$room.bookings", []] },
                      as: "booking",
                      cond: { $eq: ["$$booking.status", "active"] },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };
}

function availabilityStages() {
  const freeBeds = freeBedsExpression();
  return [
    { $set: { isAvailable: { $gt: [freeBeds, 0] } } },
    { $set: { inventoryRevision: { $add: [{ $ifNull: ["$inventoryRevision", 0] }, 1] } } },
    {
      $set: {
        bookingStatus: {
          $cond: [{ $gt: [freeBeds, 0] }, "$$REMOVE", "booked"],
        },
      },
    },
  ];
}

function reserveBedUpdate(roomNumber, booking) {
  const bookingId = String(booking.bookingId);
  const bookingData = {
    bookingId,
    source: booking.source,
    status: "active",
    bedNumber: Number(booking.bedNumber),
    deal: booking.deal || null,
    renter: booking.renter || null,
    occupantName: booking.occupantName || "",
    createdAt: booking.createdAt || new Date(),
    confirmedAt: booking.confirmedAt || new Date(),
  };
  return [
    {
      $set: {
        physicalRooms: {
          $map: {
            input: "$physicalRooms",
            as: "room",
            in: {
              $cond: [
                { $eq: ["$$room.roomNumber", String(roomNumber)] },
                {
                  $mergeObjects: [
                    "$$room",
                    {
                      bookings: {
                        $concatArrays: [
                          { $ifNull: ["$$room.bookings", []] },
                          [{ $literal: bookingData }],
                        ],
                      },
                    },
                  ],
                },
                "$$room",
              ],
            },
          },
        },
      },
    },
    ...availabilityStages(),
  ];
}

function cancelBedUpdate(bookingId, cancelledAt = new Date()) {
  return [
    {
      $set: {
        physicalRooms: {
          $map: {
            input: "$physicalRooms",
            as: "room",
            in: {
              $mergeObjects: [
                "$$room",
                {
                  bookings: {
                    $map: {
                      input: { $ifNull: ["$$room.bookings", []] },
                      as: "booking",
                      in: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$$booking.bookingId", String(bookingId)] },
                              { $eq: ["$$booking.status", "active"] },
                            ],
                          },
                          { $mergeObjects: ["$$booking", { status: "cancelled", cancelledAt: { $literal: cancelledAt } }] },
                          "$$booking",
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
    ...availabilityStages(),
  ];
}

function createOfflineBookingId() {
  return new ObjectId().toString();
}

module.exports = {
  sharingCapacities,
  sharingTypes,
  parseRoomTypes,
  activeBookingCount,
  syncPhysicalRooms,
  roomTypeSummary,
  availableRoomNumbers,
  availableBedSlots,
  bookingCondition,
  reserveBedUpdate,
  cancelBedUpdate,
  createOfflineBookingId,
};
