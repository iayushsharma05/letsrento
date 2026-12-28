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
    return totalRooms ? { capacity, totalRooms, availableRooms: totalRooms } : null;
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
    const occupiedRooms = room.totalRooms - room.availableRooms;
    if (occupiedRooms > 0 && !next.has(room.capacity)) {
      throw new Error(`The ${room.capacity}-person room group has ${occupiedRooms} confirmed booking(s) and cannot be removed.`);
    }
  }

  return updated.map((room) => {
    const current = previous.get(room.capacity);
    const occupiedRooms = current ? current.totalRooms - current.availableRooms : 0;
    if (room.totalRooms < occupiedRooms) {
      throw new Error(`The ${room.capacity}-person room count cannot be lower than its ${occupiedRooms} confirmed booking(s).`);
    }
    return { ...room, availableRooms: room.totalRooms - occupiedRooms };
  });
}

function occupantsForSharing(sharing) {
  return occupantsBySharing[sharing] || 0;
}

function roomsRequired(sharing, capacity) {
  const occupants = occupantsForSharing(sharing);
  return capacities.includes(Number(capacity)) && occupants ? Math.ceil(occupants / Number(capacity)) : 0;
}

module.exports = {
  capacities,
  sharingTypes,
  occupantsForSharing,
  roomsRequired,
  readRoomCapacities,
  readSharingRates,
  updateRoomCapacities,
};
