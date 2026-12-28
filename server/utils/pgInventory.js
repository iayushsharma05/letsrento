const capacities = [3, 4];
const sharingTypes = ["single", "double", "triple", "quadruple"];
const occupantsBySharing = { single: 1, double: 2, triple: 3, quadruple: 4 };

function parseArray(input, label) {
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      throw new Error(`Enter valid PG ${label}.`);
    }
  }
  if (!Array.isArray(input)) throw new Error(`Enter valid PG ${label}.`);
  return input;
}

function readRoomCapacities(input) {
  const seen = new Set();
  const roomCapacities = parseArray(input, "room counts").map((room) => {
    const capacity = Number(room?.capacity);
    const totalRooms = Number(room?.totalRooms);
    if (!capacities.includes(capacity) || seen.has(capacity)) {
      throw new Error("Choose each PG room capacity (3 or 4 people) only once.");
    }
    seen.add(capacity);
    if (!Number.isInteger(totalRooms) || totalRooms < 0) {
      throw new Error("Enter a whole number of rooms for each PG capacity.");
    }
    return totalRooms
      ? { capacity, totalRooms, availableRooms: totalRooms, emptyRooms: totalRooms, partialOccupancies: [] }
      : null;
  }).filter(Boolean);

  if (!roomCapacities.length) throw new Error("Add at least one PG room with a capacity of 3 or 4 people.");
  return roomCapacities;
}

function readSharingRates(input) {
  const seen = new Set();
  const rates = parseArray(input, "sharing rents").map((option) => {
    if (!sharingTypes.includes(option?.sharing) || seen.has(option.sharing)) {
      throw new Error("Choose each PG sharing rent option only once.");
    }
    seen.add(option.sharing);
    const rent = Number(option.rent);
    if (!Number.isFinite(rent) || rent < 1) {
      throw new Error("Enter a monthly rent for all four PG sharing options.");
    }
    return { sharing: option.sharing, rent };
  });
  if (sharingTypes.some((sharing) => !seen.has(sharing))) {
    throw new Error("Enter a monthly rent for single, double, three, and four sharing.");
  }
  return rates;
}

function updateRoomCapacities(input, currentCapacities) {
  const updated = readRoomCapacities(input);
  const previous = new Map(currentCapacities.map((room) => [room.capacity, room]));
  const next = new Map(updated.map((room) => [room.capacity, room]));

  for (const room of currentCapacities) {
    const emptyRooms = room.emptyRooms ?? room.availableRooms;
    const reservedRooms = room.totalRooms - emptyRooms;
    if (reservedRooms > 0 && !next.has(room.capacity)) {
      throw new Error(`The ${room.capacity}-person room group has ${reservedRooms} booked or partially occupied room(s) and cannot be removed.`);
    }
  }

  return updated.map((room) => {
    const current = previous.get(room.capacity);
    const fullRooms = current ? current.totalRooms - current.availableRooms : 0;
    const emptyRooms = current ? (current.emptyRooms ?? current.availableRooms) : 0;
    const reservedRooms = current ? current.totalRooms - emptyRooms : 0;
    if (room.totalRooms < reservedRooms) {
      throw new Error(`The ${room.capacity}-person room count cannot be lower than its ${reservedRooms} booked or partially occupied room(s).`);
    }
    return {
      ...room,
      availableRooms: room.totalRooms - fullRooms,
      emptyRooms: room.totalRooms - reservedRooms,
      partialOccupancies: current?.partialOccupancies || [],
    };
  });
}

function occupantsForSharing(sharing) {
  return occupantsBySharing[sharing] || 0;
}

function canJoinSharingRoom(room, sharing) {
  const occupants = occupantsForSharing(sharing);
  if (!occupants || !capacities.includes(Number(room?.capacity)) || occupants > Number(room.capacity)) return false;
  if (room.partialOccupancies?.some((partial) => partial.sharing === sharing && partial.occupants < occupants)) return true;
  return Number(room.emptyRooms ?? room.availableRooms) > 0;
}

function sharingReservationAvailabilityFilter(capacity, sharing) {
  const targetOccupants = occupantsForSharing(sharing);
  return {
    $expr: {
      $gt: [
        {
          $size: {
            $filter: {
              input: { $ifNull: ["$roomCapacities", []] },
              as: "room",
              cond: {
                $and: [
                  { $eq: ["$$room.capacity", Number(capacity)] },
                  { $gt: ["$$room.availableRooms", 0] },
                  {
                    $or: [
                      {
                        $gt: [
                          {
                            $size: {
                              $filter: {
                                input: { $ifNull: ["$$room.partialOccupancies", []] },
                                as: "partial",
                                cond: {
                                  $and: [
                                    { $eq: ["$$partial.sharing", sharing] },
                                    { $lt: ["$$partial.occupants", targetOccupants] },
                                  ],
                                },
                              },
                            },
                          },
                          0,
                        ],
                      },
                      { $gt: [{ $ifNull: ["$$room.emptyRooms", "$$room.availableRooms"] }, 0] },
                    ],
                  },
                ],
              },
            },
          },
        },
        0,
      ],
    },
  };
}

function sharingReservationUpdate(capacity, sharing) {
  const targetOccupants = occupantsForSharing(sharing);
  if (!capacities.includes(Number(capacity)) || !targetOccupants || targetOccupants > Number(capacity)) {
    throw new Error("Choose a valid sharing option for this room capacity.");
  }

  return [{
    $set: {
      roomCapacities: {
        $map: {
          input: { $ifNull: ["$roomCapacities", []] },
          as: "room",
          in: {
            $cond: [
              { $eq: ["$$room.capacity", Number(capacity)] },
              {
                $let: {
                  vars: {
                    partials: { $ifNull: ["$$room.partialOccupancies", []] },
                    matchingPartials: {
                      $filter: {
                        input: { $ifNull: ["$$room.partialOccupancies", []] },
                        as: "partial",
                        cond: { $eq: ["$$partial.sharing", sharing] },
                      },
                    },
                    emptyRooms: { $ifNull: ["$$room.emptyRooms", "$$room.availableRooms"] },
                  },
                  in: {
                    $let: {
                      vars: {
                        hasPartial: { $gt: [{ $size: "$$matchingPartials" }, 0] },
                        nextOccupants: {
                          $add: [{ $ifNull: [{ $arrayElemAt: ["$$matchingPartials.occupants", 0] }, 0] }, 1],
                        },
                      },
                      in: {
                        $mergeObjects: [
                          "$$room",
                          {
                            availableRooms: {
                              $cond: [
                                { $eq: ["$$nextOccupants", targetOccupants] },
                                { $subtract: ["$$room.availableRooms", 1] },
                                "$$room.availableRooms",
                              ],
                            },
                            emptyRooms: {
                              $cond: [
                                "$$hasPartial",
                                "$$emptyRooms",
                                { $subtract: ["$$emptyRooms", 1] },
                              ],
                            },
                            partialOccupancies: {
                              $cond: [
                                { $eq: ["$$nextOccupants", targetOccupants] },
                                {
                                  $filter: {
                                    input: "$$partials",
                                    as: "partial",
                                    cond: { $ne: ["$$partial.sharing", sharing] },
                                  },
                                },
                                {
                                  $cond: [
                                    "$$hasPartial",
                                    {
                                      $map: {
                                        input: "$$partials",
                                        as: "partial",
                                        in: {
                                          $cond: [
                                            { $eq: ["$$partial.sharing", sharing] },
                                            { $mergeObjects: ["$$partial", { occupants: "$$nextOccupants" }] },
                                            "$$partial",
                                          ],
                                        },
                                      },
                                    },
                                    { $concatArrays: ["$$partials", [{ sharing, occupants: 1 }]] },
                                  ],
                                },
                              ],
                            },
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
  }];
}

function sharingReservationRollbackUpdate(capacity, sharing) {
  const targetOccupants = occupantsForSharing(sharing);
  if (!capacities.includes(Number(capacity)) || !targetOccupants || targetOccupants > Number(capacity)) {
    throw new Error("Choose a valid sharing option for this room capacity.");
  }
  return [{
    $set: {
      roomCapacities: {
        $map: {
          input: { $ifNull: ["$roomCapacities", []] },
          as: "room",
          in: {
            $cond: [
              { $eq: ["$$room.capacity", Number(capacity)] },
              {
                $let: {
                  vars: {
                    partials: { $ifNull: ["$$room.partialOccupancies", []] },
                    matchingPartials: {
                      $filter: {
                        input: { $ifNull: ["$$room.partialOccupancies", []] },
                        as: "partial",
                        cond: { $eq: ["$$partial.sharing", sharing] },
                      },
                    },
                  },
                  in: {
                    $let: {
                      vars: { hasPartial: { $gt: [{ $size: "$$matchingPartials" }, 0] } },
                      in: {
                        $mergeObjects: [
                          "$$room",
                          {
                            availableRooms: {
                              $cond: [
                              { $or: [{ $eq: [targetOccupants, 1] }, { $eq: ["$$hasPartial", false] }] },
                                { $add: ["$$room.availableRooms", 1] },
                                "$$room.availableRooms",
                              ],
                            },
                            emptyRooms: {
                              $cond: [
                                { $eq: [targetOccupants, 1] },
                                { $add: [{ $ifNull: ["$$room.emptyRooms", "$$room.availableRooms"] }, 1] },
                                { $ifNull: ["$$room.emptyRooms", "$$room.availableRooms"] },
                              ],
                            },
                            partialOccupancies: {
                              $cond: [
                                { $eq: [targetOccupants, 1] },
                                "$$partials",
                                {
                                  $cond: [
                                    "$$hasPartial",
                                    {
                                      $map: {
                                        input: "$$partials",
                                        as: "partial",
                                        in: {
                                          $cond: [
                                            { $eq: ["$$partial.sharing", sharing] },
                                            { $mergeObjects: ["$$partial", { occupants: { $subtract: ["$$partial.occupants", 1] } }] },
                                            "$$partial",
                                          ],
                                        },
                                      },
                                    },
                                    { $concatArrays: ["$$partials", [{ sharing, occupants: targetOccupants - 1 }]] },
                                  ],
                                },
                              ],
                            },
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
  }];
}

module.exports = {
  capacities,
  sharingTypes,
  occupantsForSharing,
  canJoinSharingRoom,
  sharingReservationAvailabilityFilter,
  sharingReservationUpdate,
  sharingReservationRollbackUpdate,
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
};
