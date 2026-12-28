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

function parseDynamicRoomTypes(input) {
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      throw new Error("Enter valid PG sharing rents.");
    }
  }
  if (!Array.isArray(input)) throw new Error("Enter valid PG sharing rents.");
  const bySharing = new Map();
  for (const item of input) {
    const sharingType = item?.sharingType || item?.sharing;
    if (!sharingTypes.includes(sharingType) || bySharing.has(sharingType)) {
      throw new Error("Choose each PG sharing type only once.");
    }
    const rent = Number(item.rent);
    const securityDeposit = Number(item.securityDeposit || 0);
    if (!Number.isFinite(rent) || rent < 1) throw new Error(`Enter the monthly rent for ${sharingType} sharing.`);
    if (!Number.isFinite(securityDeposit) || securityDeposit < 0) {
      throw new Error(`Enter a valid security deposit for ${sharingType} sharing.`);
    }
    bySharing.set(sharingType, {
      sharingType,
      capacity: sharingCapacities[sharingType],
      totalRooms: 0,
      rent,
      securityDeposit,
      airConditioning: Boolean(item.airConditioning),
      wifi: Boolean(item.wifi),
      furnishing: ["Furnished", "Unfurnished"].includes(item.furnishing) ? item.furnishing : "Unfurnished",
      foodAvailable: Boolean(item.foodAvailable),
      additionalFacilities: String(item.additionalFacilities || "").trim().slice(0, 500),
      photos: Array.isArray(item.photos) ? item.photos.filter((photo) => typeof photo === "string").slice(0, 5) : [],
    });
  }
  if (sharingTypes.some((sharingType) => !bySharing.has(sharingType))) {
    throw new Error("Enter monthly rent for Single, Double, Triple, and Four-sharing.");
  }
  return sharingTypes.map((sharingType) => bySharing.get(sharingType));
}

function createUnassignedPhysicalRooms(totalRooms) {
  const count = Number(totalRooms);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("Enter a whole number of PG rooms greater than zero.");
  }
  return Array.from({ length: count }, (_, index) => ({
    roomNumber: String(index + 101),
    roomTypeId: null,
    sharingType: null,
    capacity: 0,
    manualBlocked: false,
    blockedBeds: [],
    bookings: [],
  }));
}

function syncDynamicPhysicalRooms(totalRooms, currentRooms = []) {
  const count = Number(totalRooms);
  if (!Number.isInteger(count) || count < 1) throw new Error("Enter a whole number of PG rooms greater than zero.");
  const retained = currentRooms.filter((room) =>
    (room.bookings || []).length > 0 || room.manualBlocked || (room.blockedBeds || []).length > 0
  );
  if (count < retained.length) {
    throw new Error(`Room count cannot be lower than the ${retained.length} room(s) with booking history or manual blocks.`);
  }
  const availableToKeep = currentRooms.filter((room) => !retained.includes(room));
  const nextRooms = [...retained, ...availableToKeep].slice(0, count).map((room) => {
    const keepAssignment = activeBookingCount(room) > 0 || room.manualBlocked || (room.blockedBeds || []).length > 0;
    return {
      ...room,
      roomTypeId: keepAssignment ? room.sharingType || room.roomTypeId : null,
      sharingType: keepAssignment ? room.sharingType || room.roomTypeId : null,
      capacity: keepAssignment ? Number(room.capacity) : 0,
      manualBlocked: Boolean(room.manualBlocked),
      blockedBeds: room.blockedBeds || [],
      bookings: room.bookings || [],
    };
  });
  const usedNumbers = new Set(nextRooms.map((room) => String(room.roomNumber)));
  let nextNumber = 101;
  while (nextRooms.length < count) {
    while (usedNumbers.has(String(nextNumber))) nextNumber += 1;
    nextRooms.push({
      roomNumber: String(nextNumber),
      roomTypeId: null,
      sharingType: null,
      capacity: 0,
      manualBlocked: false,
      blockedBeds: [],
      bookings: [],
    });
    usedNumbers.add(String(nextNumber++));
  }
  if (new Set(nextRooms.map((room) => String(room.roomNumber))).size !== nextRooms.length) {
    throw new Error("PG room numbers must be unique within the property.");
  }
  return nextRooms.sort((left, right) => String(left.roomNumber).localeCompare(String(right.roomNumber), undefined, { numeric: true }));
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
    const unassignedRooms = rooms.filter((room) => !room.sharingType && !room.manualBlocked);
    let availableBeds = 0;
    let onlineBookedBeds = 0;
    let offlineBookedBeds = 0;
    let fullyOccupiedRooms = 0;
    let partiallyOccupiedRooms = 0;
    let emptyRooms = 0;
    for (const room of matchingRooms) {
      const bookings = (room.bookings || []).filter((booking) => booking.status === "active");
      const blockedBeds = room.blockedBeds || [];
      const remaining = room.manualBlocked
        ? 0
        : Math.max(0, room.capacity - bookings.length - blockedBeds.filter((bed) => !bookings.some((booking) => booking.bedNumber === bed)).length);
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
      availableBeds: availableBeds + unassignedRooms.length * type.capacity,
      unassignedRooms: unassignedRooms.length,
      onlineBookedBeds,
      offlineBookedBeds,
      fullyOccupiedRooms,
      partiallyOccupiedRooms,
      emptyRooms,
    };
  });
}

function physicalInventorySummary(rooms = []) {
  const summary = {
    totalRooms: rooms.length,
    vacantRooms: 0,
    partiallyOccupiedRooms: 0,
    fullRooms: 0,
    availableRooms: 0,
    availableBeds: 0,
    unassignedRooms: 0,
  };
  for (const room of rooms) {
    const active = (room.bookings || []).filter((booking) => booking.status === "active");
    const occupiedBeds = new Set(active.map((booking) => Number(booking.bedNumber)));
    const blockedBeds = (room.blockedBeds || []).filter((bed) => !occupiedBeds.has(Number(bed))).length;
    const available = room.manualBlocked
      ? 0
      : Math.max(0, Number(room.capacity || 0) - active.length - blockedBeds);
    if (!active.length && !room.manualBlocked) summary.vacantRooms += 1;
    if (active.length && available) summary.partiallyOccupiedRooms += 1;
    if (room.manualBlocked || (room.capacity > 0 && !available)) summary.fullRooms += 1;
    if (!room.manualBlocked && (!room.sharingType || available > 0)) summary.availableRooms += 1;
    summary.availableBeds += available;
    if (!room.sharingType && !room.manualBlocked) summary.unassignedRooms += 1;
  }
  return summary;
}

function availableRoomNumbers(property, sharingType) {
  return [...new Set(availableBedSlots(property, sharingType).map((slot) => slot.roomNumber))];
}

function availableBedSlots(property, sharingType) {
  const capacity = sharingCapacities[sharingType];
  return (property.physicalRooms || [])
    .filter((room) => !room.manualBlocked && (
      (room.sharingType === sharingType && activeBookingCount(room) < room.capacity)
      || (!room.sharingType && Number(room.capacity) === 0)
    ))
    .sort((left, right) => {
      const leftUnassigned = !left.sharingType;
      const rightUnassigned = !right.sharingType;
      if (leftUnassigned !== rightUnassigned) return Number(leftUnassigned) - Number(rightUnassigned);
      return activeBookingCount(right) - activeBookingCount(left)
        || String(left.roomNumber).localeCompare(String(right.roomNumber), undefined, { numeric: true });
    })
    .flatMap((room) => {
      const occupiedBeds = new Set((room.bookings || [])
        .filter((booking) => booking.status === "active")
        .map((booking) => Number(booking.bedNumber)));
      const assignedCapacity = room.sharingType ? Number(room.capacity) : capacity;
      const blockedBeds = new Set(room.blockedBeds || []);
      return Array.from({ length: assignedCapacity }, (_, index) => index + 1)
        .filter((bedNumber) => !occupiedBeds.has(bedNumber) && !blockedBeds.has(bedNumber))
        .map((bedNumber) => ({
          roomNumber: String(room.roomNumber),
          bedNumber,
          ...(!room.sharingType ? { assignSharing: true } : {}),
        }));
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
            { $eq: ["$$selectedRoom.roomNumber", String(roomNumber)] },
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
                {
                  $cond: [
                    { $eq: [{ $ifNull: ["$$selectedRoom.capacity", 0] }, 0] },
                    sharingCapacities[sharingType],
                    "$$selectedRoom.capacity",
                  ],
                },
              ],
            },
            { $ne: ["$$selectedRoom.manualBlocked", true] },
            ...(sharingType ? [{
              $or: [
                { $eq: ["$$selectedRoom.sharingType", sharingType] },
                { $eq: [{ $ifNull: ["$$selectedRoom.sharingType", null] }, null] },
              ],
            }] : []),
            ...(sharingType ? [{
              $or: [
                { $eq: [{ $ifNull: ["$$selectedRoom.capacity", 0] }, 0] },
                { $eq: ["$$selectedRoom.capacity", sharingCapacities[sharingType]] },
              ],
            }] : []),
            ...(bedNumber ? [{
              $eq: [
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$$selectedRoom.blockedBeds", []] },
                      as: "blockedBed",
                      cond: { $eq: ["$$blockedBed", Number(bedNumber)] },
                    },
                  },
                },
                0,
              ],
            }] : []),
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
          $cond: [
            { $eq: ["$$room.manualBlocked", true] },
            0,
            {
              $cond: [
                { $eq: [{ $ifNull: ["$$room.capacity", 0] }, 0] },
                1,
                {
                  $max: [
                    0,
                    {
                      $subtract: [
                        "$$room.capacity",
                        {
                          $add: [
                            {
                              $size: {
                                $filter: {
                                  input: { $ifNull: ["$$room.bookings", []] },
                                  as: "booking",
                                  cond: { $eq: ["$$booking.status", "active"] },
                                },
                              },
                            },
                            { $size: { $ifNull: ["$$room.blockedBeds", []] } },
                          ],
                        },
                      ],
                    },
                  ],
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
                      ...(booking.sharingType ? {
                        roomTypeId: {
                          $cond: [
                            { $eq: [{ $ifNull: ["$$room.capacity", 0] }, 0] },
                            booking.sharingType,
                            "$$room.roomTypeId",
                          ],
                        },
                        sharingType: {
                          $cond: [
                            { $eq: [{ $ifNull: ["$$room.capacity", 0] }, 0] },
                            booking.sharingType,
                            "$$room.sharingType",
                          ],
                        },
                        capacity: {
                          $cond: [
                            { $eq: [{ $ifNull: ["$$room.capacity", 0] }, 0] },
                            sharingCapacities[booking.sharingType],
                            "$$room.capacity",
                          ],
                        },
                      } : {}),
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

function cancelBedUpdate(bookingId, cancelledAt = new Date(), resetWhenVacant = true) {
  return [
    {
      $set: {
        physicalRooms: {
          $map: {
            input: "$physicalRooms",
            as: "room",
            in: {
              $let: {
                vars: {
                  nextBookings: {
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
                in: {
                  $let: {
                    vars: {
                      resetRoom: {
                        $and: [
                          Boolean(resetWhenVacant),
                          { $ne: ["$$room.manualBlocked", true] },
                          { $eq: [{ $size: { $ifNull: ["$$room.blockedBeds", []] } }, 0] },
                          {
                            $eq: [
                              {
                                $size: {
                                  $filter: {
                                    input: "$$nextBookings",
                                    as: "booking",
                                    cond: { $eq: ["$$booking.status", "active"] },
                                  },
                                },
                              },
                              0,
                            ],
                          },
                        ],
                      },
                    },
                    in: {
                      $mergeObjects: [
                        "$$room",
                        {
                          bookings: "$$nextBookings",
                          roomTypeId: { $cond: ["$$resetRoom", null, "$$room.roomTypeId"] },
                          sharingType: { $cond: ["$$resetRoom", null, "$$room.sharingType"] },
                          capacity: { $cond: ["$$resetRoom", 0, "$$room.capacity"] },
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    ...availabilityStages(),
  ];
}

function setManualRoomBlockedUpdate(roomNumber, blocked, resetWhenVacant = true) {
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
                  $let: {
                    vars: {
                      resetRoom: {
                        $and: [
                          Boolean(resetWhenVacant),
                          { $eq: [Boolean(blocked), false] },
                          {
                            $eq: [
                              {
                                $size: {
                                  $filter: {
                                    input: { $ifNull: ["$$room.bookings", []] },
                                    as: "booking",
                                    cond: { $eq: ["$$booking.status", "active"] },
                                  },
                                },
                              },
                              0,
                            ],
                          },
                          { $eq: [{ $size: { $ifNull: ["$$room.blockedBeds", []] } }, 0] },
                        ],
                      },
                    },
                    in: {
                      $mergeObjects: [
                        "$$room",
                        {
                          manualBlocked: Boolean(blocked),
                          roomTypeId: { $cond: ["$$resetRoom", null, "$$room.roomTypeId"] },
                          sharingType: { $cond: ["$$resetRoom", null, "$$room.sharingType"] },
                          capacity: { $cond: ["$$resetRoom", 0, "$$room.capacity"] },
                        },
                      ],
                    },
                  },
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

function setManualBedBlockedUpdate(roomNumber, bedNumber, blocked, resetWhenVacant = true) {
  const currentBeds = { $ifNull: ["$$room.blockedBeds", []] };
  const updatedBeds = blocked
    ? { $setUnion: [currentBeds, [Number(bedNumber)]] }
    : { $setDifference: [currentBeds, [Number(bedNumber)]] };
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
                  $let: {
                    vars: { nextBeds: updatedBeds },
                    in: {
                      $let: {
                        vars: {
                          resetRoom: {
                            $and: [
                              Boolean(resetWhenVacant),
                              { $eq: [Boolean(blocked), false] },
                              { $ne: ["$$room.manualBlocked", true] },
                              {
                                $eq: [
                                  {
                                    $size: {
                                      $filter: {
                                        input: { $ifNull: ["$$room.bookings", []] },
                                        as: "booking",
                                        cond: { $eq: ["$$booking.status", "active"] },
                                      },
                                    },
                                  },
                                  0,
                                ],
                              },
                              { $eq: [{ $size: "$$nextBeds" }, 0] },
                            ],
                          },
                        },
                        in: {
                          $mergeObjects: [
                            "$$room",
                            {
                              blockedBeds: "$$nextBeds",
                              roomTypeId: { $cond: ["$$resetRoom", null, "$$room.roomTypeId"] },
                              sharingType: { $cond: ["$$resetRoom", null, "$$room.sharingType"] },
                              capacity: { $cond: ["$$resetRoom", 0, "$$room.capacity"] },
                            },
                          ],
                        },
                      },
                    },
                  },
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

function createOfflineBookingId() {
  return new ObjectId().toString();
}

module.exports = {
  sharingCapacities,
  sharingTypes,
  parseRoomTypes,
  parseDynamicRoomTypes,
  activeBookingCount,
  createUnassignedPhysicalRooms,
  syncDynamicPhysicalRooms,
  syncPhysicalRooms,
  roomTypeSummary,
  physicalInventorySummary,
  availableRoomNumbers,
  availableBedSlots,
  bookingCondition,
  reserveBedUpdate,
  cancelBedUpdate,
  setManualRoomBlockedUpdate,
  setManualBedBlockedUpdate,
  availabilityStages,
  createOfflineBookingId,
};
