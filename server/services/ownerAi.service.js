const { physicalInventorySummary } = require("../utils/pgRoomInventory");

const AI_TIMEOUT_MS = 8000;

const SHARING_LABELS = {
  single: "Single sharing",
  double: "Double sharing",
  triple: "Triple sharing",
  quadruple: "Four sharing",
};

const computeRoomStatsForProperty = (property) => {
  const isPg = property.propertyType === "PG";
  const rooms = Array.isArray(property.physicalRooms) ? property.physicalRooms : [];

  if (isPg && rooms.length > 0) {
    const base = physicalInventorySummary(rooms);
    let totalBeds = 0;
    let occupiedBeds = 0;
    let onlineBeds = 0;
    let offlineBeds = 0;
    let blockedBeds = 0;
    let blockedRooms = 0;
    const bySharing = {};
    const emptyRoomNumbers = [];
    const partialRooms = [];

    for (const room of rooms) {
      const active = (room.bookings || []).filter((booking) => booking.status === "active");
      const occupiedSet = new Set(active.map((booking) => Number(booking.bedNumber)));
      const roomBlockedBeds = (room.blockedBeds || []).filter((bed) => !occupiedSet.has(Number(bed))).length;
      const cap = Number(room.capacity || 0);
      const roomAvailable = room.manualBlocked ? 0 : Math.max(0, cap - active.length - roomBlockedBeds);

      totalBeds += cap;
      occupiedBeds += active.length;
      onlineBeds += active.filter((b) => b.source === "ONLINE").length;
      offlineBeds += active.filter((b) => b.source === "OFFLINE").length;
      blockedBeds += roomBlockedBeds;
      if (room.manualBlocked) blockedRooms += 1;
      else if (active.length === 0) emptyRoomNumbers.push(room.roomNumber);
      else if (roomAvailable > 0) {
        partialRooms.push({
          roomNumber: room.roomNumber,
          sharingType: room.sharingType || "unassigned",
          occupied: active.length,
          empty: roomAvailable,
          capacity: cap,
        });
      }

      if (room.sharingType) {
        if (!bySharing[room.sharingType]) {
          bySharing[room.sharingType] = {
            sharingType: room.sharingType,
            label: SHARING_LABELS[room.sharingType] || room.sharingType,
            rooms: 0,
            totalBeds: 0,
            occupiedBeds: 0,
            availableBeds: 0,
          };
        }
        bySharing[room.sharingType].rooms += 1;
        bySharing[room.sharingType].totalBeds += cap;
        bySharing[room.sharingType].occupiedBeds += active.length;
        bySharing[room.sharingType].availableBeds += roomAvailable;
      }
    }

    const occupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

    return {
      hasPhysicalInventory: true,
      totalRooms: base.totalRooms,
      emptyRooms: base.vacantRooms,
      unassignedRooms: base.unassignedRooms,
      partiallyOccupiedRooms: base.partiallyOccupiedRooms,
      fullRooms: base.fullRooms,
      blockedRooms,
      availableRooms: base.availableRooms,
      totalBeds,
      occupiedBeds,
      onlineBeds,
      offlineBeds,
      blockedBeds,
      emptyBeds: base.availableBeds,
      occupancyRate,
      emptyRoomNumbers,
      partialRooms,
      bySharing: Object.values(bySharing),
    };
  }

  // Legacy roomCapacities / roomOptions fallback.
  if (isPg && Array.isArray(property.roomCapacities) && property.roomCapacities.length > 0) {
    const totalRooms = property.roomCapacities.reduce((sum, r) => sum + Number(r.totalRooms || 0), 0);
    const availableRooms = property.roomCapacities.reduce((sum, r) => sum + Number(r.availableRooms || 0), 0);
    return {
      hasPhysicalInventory: false,
      totalRooms,
      emptyRooms: availableRooms,
      unassignedRooms: 0,
      partiallyOccupiedRooms: 0,
      fullRooms: Math.max(0, totalRooms - availableRooms),
      blockedRooms: 0,
      availableRooms,
      totalBeds: 0,
      occupiedBeds: 0,
      onlineBeds: 0,
      offlineBeds: 0,
      blockedBeds: 0,
      emptyBeds: 0,
      occupancyRate: totalRooms > 0 ? Math.round(((totalRooms - availableRooms) / totalRooms) * 100) : 0,
      emptyRoomNumbers: [],
      partialRooms: [],
      bySharing: [],
    };
  }

  if (isPg && Array.isArray(property.roomOptions) && property.roomOptions.length > 0) {
    const totalRooms = property.roomOptions.reduce((sum, r) => sum + Number(r.totalRooms || 0), 0);
    const availableRooms = property.roomOptions.reduce((sum, r) => sum + Number(r.availableRooms || 0), 0);
    return {
      hasPhysicalInventory: false,
      totalRooms,
      emptyRooms: availableRooms,
      unassignedRooms: 0,
      partiallyOccupiedRooms: 0,
      fullRooms: Math.max(0, totalRooms - availableRooms),
      blockedRooms: 0,
      availableRooms,
      totalBeds: 0,
      occupiedBeds: 0,
      onlineBeds: 0,
      offlineBeds: 0,
      blockedBeds: 0,
      emptyBeds: 0,
      occupancyRate: totalRooms > 0 ? Math.round(((totalRooms - availableRooms) / totalRooms) * 100) : 0,
      emptyRoomNumbers: [],
      partialRooms: [],
      bySharing: [],
    };
  }

  return {
    hasPhysicalInventory: false,
    totalRooms: 1,
    emptyRooms: property.isAvailable ? 1 : 0,
    unassignedRooms: 0,
    partiallyOccupiedRooms: 0,
    fullRooms: property.isAvailable ? 0 : 1,
    blockedRooms: 0,
    availableRooms: property.isAvailable ? 1 : 0,
    totalBeds: 0,
    occupiedBeds: 0,
    onlineBeds: 0,
    offlineBeds: 0,
    blockedBeds: 0,
    emptyBeds: 0,
    occupancyRate: property.isAvailable ? 0 : 100,
    emptyRoomNumbers: [],
    partialRooms: [],
    bySharing: [],
  };
};

const estimatePropertyMonthlyRevenue = (property, roomStats) => {
  if (property.propertyType === "PG" && Array.isArray(property.roomTypes) && property.roomTypes.length > 0) {
    const rentBySharing = new Map(property.roomTypes.map((r) => [r.sharingType, Number(r.rent || 0)]));
    return roomStats.bySharing.reduce(
      (sum, item) => sum + (item.occupiedBeds * (rentBySharing.get(item.sharingType) || Number(property.rent || 0))),
      0
    );
  }
  return property.isAvailable ? 0 : Number(property.rent || 0);
};

const buildOwnerInsights = ({ properties = [], messageStats = [], dealStats = [] }) => {
  const msgByProperty = new Map(messageStats.map((row) => [String(row.propertyId), row]));
  const dealByProperty = new Map(dealStats.map((row) => [String(row.propertyId), row]));

  const globalUniqueRenters = new Set();
  const perProperty = properties.map((property) => {
    const id = String(property._id);
    const roomStats = computeRoomStatsForProperty(property);
    const msg = msgByProperty.get(id) || { totalMessages: 0, incomingMessages: 0, uniqueSenders: [] };
    const deal = dealByProperty.get(id) || { pending: 0, accepted: 0, confirmed: 0, rejected: 0, cancelled: 0 };

    for (const renterId of msg.uniqueSenders || []) {
      globalUniqueRenters.add(String(renterId));
    }

    const estimatedMonthlyRevenue = estimatePropertyMonthlyRevenue(property, roomStats);
    const conversionRate = property.views > 0
      ? Number((((msg.uniqueSenders?.length || 0) / property.views) * 100).toFixed(1))
      : 0;

    return {
      _id: id,
      propertyId: property.propertyId || "",
      title: property.title,
      propertyType: property.propertyType || "Flat",
      city: property.city || "",
      locality: property.locality || "",
      rent: Number(property.rent || 0),
      status: property.status || "approved",
      isAvailable: property.isAvailable !== false,
      views: Number(property.views || 0),
      savedCount: Number(property.savedCount || 0),
      imageCount: Array.isArray(property.images) ? property.images.length : 0,
      hasCoordinates: Array.isArray(property.location?.coordinates) && property.location.coordinates.length === 2,
      ratingAverage: Number(property.ratingAverage || 0),
      ratingCount: Number(property.ratingCount || 0),
      messagesReceived: Number(msg.incomingMessages || 0),
      totalMessages: Number(msg.totalMessages || 0),
      peopleReached: Number(msg.uniqueSenders?.length || 0),
      conversionRate,
      deals: {
        pending: Number(deal.pending || 0),
        accepted: Number(deal.accepted || 0),
        confirmed: Number(deal.confirmed || 0),
        rejected: Number(deal.rejected || 0),
        cancelled: Number(deal.cancelled || 0),
      },
      estimatedMonthlyRevenue,
      inventory: roomStats,
    };
  });

  const totals = perProperty.reduce((acc, prop) => {
    acc.totalProperties += 1;
    acc.availableProperties += prop.isAvailable && prop.status !== "archived" ? 1 : 0;
    acc.totalViews += prop.views;
    acc.totalMessages += prop.messagesReceived;
    acc.pendingOffers += prop.deals.pending;
    acc.acceptedOffers += prop.deals.accepted;
    acc.confirmedDeals += prop.deals.confirmed;
    acc.totalRooms += prop.inventory.totalRooms;
    acc.emptyRooms += prop.inventory.emptyRooms;
    acc.unassignedRooms += prop.inventory.unassignedRooms;
    acc.partiallyOccupiedRooms += prop.inventory.partiallyOccupiedRooms;
    acc.fullRooms += prop.inventory.fullRooms;
    acc.blockedRooms += prop.inventory.blockedRooms;
    acc.totalBeds += prop.inventory.totalBeds;
    acc.occupiedBeds += prop.inventory.occupiedBeds;
    acc.emptyBeds += prop.inventory.emptyBeds;
    acc.blockedBeds += prop.inventory.blockedBeds;
    acc.estimatedMonthlyRevenue += prop.estimatedMonthlyRevenue;
    if (prop.ratingCount > 0) {
      acc._ratingScoreSum += prop.ratingAverage * prop.ratingCount;
      acc.totalRatings += prop.ratingCount;
    }
    return acc;
  }, {
    totalProperties: 0,
    availableProperties: 0,
    totalViews: 0,
    uniquePeopleReached: globalUniqueRenters.size,
    totalMessages: 0,
    pendingOffers: 0,
    acceptedOffers: 0,
    confirmedDeals: 0,
    totalRooms: 0,
    emptyRooms: 0,
    unassignedRooms: 0,
    partiallyOccupiedRooms: 0,
    fullRooms: 0,
    blockedRooms: 0,
    totalBeds: 0,
    occupiedBeds: 0,
    emptyBeds: 0,
    blockedBeds: 0,
    occupancyRate: 0,
    estimatedMonthlyRevenue: 0,
    averageRating: 0,
    totalRatings: 0,
    _ratingScoreSum: 0,
  });

  totals.occupancyRate = totals.totalBeds > 0
    ? Math.round((totals.occupiedBeds / totals.totalBeds) * 100)
    : 0;
  totals.averageRating = totals.totalRatings > 0
    ? Number((totals._ratingScoreSum / totals.totalRatings).toFixed(1))
    : 0;
  delete totals._ratingScoreSum;

  // Grounded, factual smart action recommendations (never hallucinated).
  const suggestions = [];
  if (totals.pendingOffers > 0) {
    suggestions.push({
      tone: "action",
      title: `${totals.pendingOffers} pending ${totals.pendingOffers === 1 ? "offer" : "offers"} waiting`,
      text: "Review and respond in My chats before renters choose another property.",
      to: "/messages",
    });
  }
  const highViewsLowInquiry = perProperty.find((p) => p.status !== "archived" && p.views >= 10 && p.peopleReached === 0);
  if (highViewsLowInquiry) {
    suggestions.push({
      tone: "tip",
      title: `${highViewsLowInquiry.title} has views but no inquiries`,
      text: `${highViewsLowInquiry.views} views and 0 messages yet. Consider refreshing photos or reviewing rent.`,
      to: `/seller/properties/${highViewsLowInquiry._id}/edit`,
    });
  }
  const missingPhotos = perProperty.find((p) => p.status !== "archived" && p.imageCount === 0);
  if (missingPhotos) {
    suggestions.push({
      tone: "tip",
      title: `Add photos to ${missingPhotos.title}`,
      text: "Listings with clear room photos get more tenant views and inquiries.",
      to: `/seller/properties/${missingPhotos._id}/edit`,
    });
  }
  const missingCoords = perProperty.find((p) => p.status !== "archived" && !p.hasCoordinates);
  if (missingCoords) {
    suggestions.push({
      tone: "tip",
      title: `Pin exact map location for ${missingCoords.title}`,
      text: "Adding map coordinates helps your listing show up in tenant AI Location Match searches.",
      to: `/seller/properties/${missingCoords._id}/edit`,
    });
  }
  if (totals.emptyBeds > 0 || totals.unassignedRooms > 0) {
    suggestions.push({
      tone: "info",
      title: `${totals.emptyBeds} empty ${totals.emptyBeds === 1 ? "bed" : "beds"}${totals.unassignedRooms ? ` & ${totals.unassignedRooms} unassigned rooms` : ""} ready to fill`,
      text: "Check your PG room inventory to update availability or mark offline bookings.",
      to: "/seller/properties",
    });
  }

  return { totals, properties: perProperty, suggestions };
};

const matchPropertyInQuestion = (questionLower, properties = []) => {
  if (!properties.length) return null;
  let best = null;
  let bestScore = 0;

  for (const prop of properties) {
    const titleLower = String(prop.title || "").toLowerCase();
    const idLower = String(prop.propertyId || "").toLowerCase();
    if (idLower && questionLower.includes(idLower)) return prop;
    if (titleLower && questionLower.includes(titleLower)) return prop;

    const words = titleLower.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !["the", "for", "and", "residency", "hostel", "flat", "home"].includes(w));
    const matches = words.filter((word) => questionLower.includes(word)).length;
    if (matches > bestScore) {
      bestScore = matches;
      best = prop;
    }
  }
  return bestScore >= 1 ? best : null;
};

const answerOwnerQuestionRuleBased = (question, insights) => {
  const q = String(question || "").trim().toLowerCase();
  const { totals, properties } = insights;

  if (!properties.length) {
    return {
      answer: "You don't have any properties listed yet. Add your first listing to start tracking views, messages, rooms, and beds.",
      dataCards: [],
      matchedProperty: null,
      highlights: [],
    };
  }

  const target = matchPropertyInQuestion(q, properties);
  const scopeList = target ? [target] : properties;
  const scopeLabel = target ? target.title : `all ${properties.length} ${properties.length === 1 ? "property" : "properties"}`;

  const wantsBeds = /\bbeds?\b|\bspots?\b|\bseats?\b/.test(q);
  const wantsRooms = /\brooms?\b|\bvacant\b|\bunassigned\b/.test(q);
  const wantsEmpty = /\bempty\b|\bvacant\b|\bavailable\b|\bleft\b|\bfree\b|\bopen\b|\bremaining\b/.test(q);
  const wantsOccupied = /\boccupied\b|\bbooked\b|\bfilled\b|\boccupancy\b|\bfull\b/.test(q);
  const wantsViews = /\bviews?\b|\btraffic\b|\bseen\b|\bpopular\b|\bmost\s+viewed\b|\btop\b/.test(q);
  const wantsMessages = /\bmessag\w*\b|\bchat\w*\b|\binquir\w*\b|\breach\w*\b|\bcontact\w*\b|\bpeople\b|\busers?\b/.test(q);
  const wantsOffers = /\boffers?\b|\bdeals?\b|\bpending\b|\bconfirmed\b|\baccepted\b/.test(q);
  const wantsRevenue = /\brevenue\b|\bincome\b|\bearning\w*\b|\brent\b|\bmoney\b|\bprofit\b/.test(q);
  const wantsRating = /\bratings?\b|\breviews?\b|\bstars?\b|\bhomes?\s+rat\w*\b|\bbest\b/.test(q);
  const wantsSharing = /\bsharing\b|\bsingle\b|\bdouble\b|\btriple\b|\bquad\b|\bfour\b/.test(q);

  const dataCards = [];
  const highlights = [];
  let answer = "";

  if (wantsSharing) {
    const agg = {};
    for (const p of scopeList) {
      for (const s of p.inventory.bySharing || []) {
        if (!agg[s.sharingType]) agg[s.sharingType] = { label: s.label, rooms: 0, totalBeds: 0, occupiedBeds: 0, availableBeds: 0 };
        agg[s.sharingType].rooms += s.rooms;
        agg[s.sharingType].totalBeds += s.totalBeds;
        agg[s.sharingType].occupiedBeds += s.occupiedBeds;
        agg[s.sharingType].availableBeds += s.availableBeds;
      }
    }
    const list = Object.values(agg);
    if (!list.length) {
      answer = `No assigned sharing rooms found in ${scopeLabel}. If your PG uses dynamic rooms, they appear as unassigned until a booking is confirmed.`;
    } else {
      const mostEmpty = [...list].sort((a, b) => b.availableBeds - a.availableBeds)[0];
      answer = `Sharing breakdown for ${scopeLabel}: ${list.map((i) => `${i.label} has ${i.availableBeds} empty of ${i.totalBeds} beds (${i.rooms} rooms)`).join("; ")}. ${mostEmpty.label} currently has the most open beds (${mostEmpty.availableBeds}).`;
      list.forEach((i) => dataCards.push({ label: i.label, value: `${i.availableBeds}/${i.totalBeds} empty`, sub: `${i.rooms} rooms` }));
    }
  } else if (wantsBeds || (wantsRooms && wantsEmpty) || (wantsRooms && wantsOccupied) || wantsRooms || wantsOccupied) {
    const tRooms = target ? target.inventory.totalRooms : totals.totalRooms;
    const eRooms = target ? target.inventory.emptyRooms : totals.emptyRooms;
    const uRooms = target ? target.inventory.unassignedRooms : totals.unassignedRooms;
    const pRooms = target ? target.inventory.partiallyOccupiedRooms : totals.partiallyOccupiedRooms;
    const fRooms = target ? target.inventory.fullRooms : totals.fullRooms;
    const bRooms = target ? target.inventory.blockedRooms : totals.blockedRooms;
    const tBeds = target ? target.inventory.totalBeds : totals.totalBeds;
    const oBeds = target ? target.inventory.occupiedBeds : totals.occupiedBeds;
    const eBeds = target ? target.inventory.emptyBeds : totals.emptyBeds;
    const occRate = target ? target.inventory.occupancyRate : totals.occupancyRate;

    if (wantsBeds) {
      answer = `Across ${scopeLabel}, you have ${eBeds} empty ${eBeds === 1 ? "bed" : "beds"} ready to book`
        + (uRooms > 0 ? ` plus ${uRooms} unassigned empty ${uRooms === 1 ? "room" : "rooms"} (capacity chosen when booked)` : "")
        + `. Currently ${oBeds} of ${tBeds} assigned beds are occupied (${occRate}% occupancy).`;
    } else if (wantsOccupied) {
      answer = `${scopeLabel} is at ${occRate}% occupancy: ${oBeds} of ${tBeds} assigned beds occupied, ${fRooms} full ${fRooms === 1 ? "room" : "rooms"}, ${pRooms} partially occupied, and ${eRooms} completely empty ${eRooms === 1 ? "room" : "rooms"}.`;
    } else {
      answer = `Across ${scopeLabel}, you have ${eRooms} completely empty ${eRooms === 1 ? "room" : "rooms"} out of ${tRooms} total rooms`
        + (uRooms > 0 ? ` (${uRooms} unassigned)` : "")
        + `, ${pRooms} partially occupied, ${fRooms} full`
        + (bRooms > 0 ? `, and ${bRooms} manually blocked` : "")
        + `.`;
    }

    dataCards.push(
      { label: "Empty beds", value: eBeds, sub: `of ${tBeds} assigned` },
      { label: "Empty rooms", value: eRooms, sub: uRooms > 0 ? `${uRooms} unassigned` : `of ${tRooms} total` },
      { label: "Occupied beds", value: oBeds, sub: `${occRate}% occupancy` },
      { label: "Full rooms", value: fRooms, sub: `${pRooms} partial` },
    );

    if (target?.inventory.emptyRoomNumbers?.length) {
      highlights.push(`Empty room numbers in ${target.title}: ${target.inventory.emptyRoomNumbers.slice(0, 15).join(", ")}.`);
    }
    if (target?.inventory.partialRooms?.length) {
      highlights.push(
        `Partially filled rooms: ${target.inventory.partialRooms.slice(0, 6).map((r) => `Room ${r.roomNumber} (${r.empty} bed${r.empty === 1 ? "" : "s"} left)`).join(", ")}.`
      );
    }
    if (!target) {
      properties.forEach((p) => {
        highlights.push(`${p.title}: ${p.inventory.emptyBeds} empty beds · ${p.inventory.emptyRooms} empty rooms (of ${p.inventory.totalRooms}).`);
      });
    }
  } else if (wantsViews) {
    const sorted = [...scopeList].sort((a, b) => b.views - a.views);
    const top = sorted[0];
    const totalV = target ? target.views : totals.totalViews;
    answer = target
      ? `${target.title} has ${target.views.toLocaleString("en-IN")} total views and ${target.peopleReached} unique ${target.peopleReached === 1 ? "person has" : "people have"} messaged about it (${target.conversionRate}% inquiry rate).`
      : `Your listings have ${totalV.toLocaleString("en-IN")} total views. Top performing: ${top.title} with ${top.views.toLocaleString("en-IN")} views.`;
    dataCards.push(
      { label: "Total views", value: totalV.toLocaleString("en-IN") },
      { label: "Top listing", value: top.title, sub: `${top.views} views` },
      { label: "People reached", value: target ? target.peopleReached : totals.uniquePeopleReached },
    );
    sorted.slice(0, 5).forEach((p) => highlights.push(`${p.title}: ${p.views} views · ${p.peopleReached} messaged.`));
  } else if (wantsMessages) {
    const msgs = target ? target.messagesReceived : totals.totalMessages;
    const people = target ? target.peopleReached : totals.uniquePeopleReached;
    answer = `You received ${msgs.toLocaleString("en-IN")} incoming ${msgs === 1 ? "message" : "messages"} from ${people} unique ${people === 1 ? "renter" : "renters"} across ${scopeLabel}.`;
    dataCards.push(
      { label: "People messaged", value: people },
      { label: "Incoming messages", value: msgs },
      { label: "Total views", value: target ? target.views : totals.totalViews },
    );
    scopeList.forEach((p) => highlights.push(`${p.title}: ${p.peopleReached} renters · ${p.messagesReceived} incoming messages.`));
  } else if (wantsOffers) {
    const pending = target ? target.deals.pending : totals.pendingOffers;
    const accepted = target ? target.deals.accepted : totals.acceptedOffers;
    const confirmed = target ? target.deals.confirmed : totals.confirmedDeals;
    answer = `Across ${scopeLabel}: ${pending} pending ${pending === 1 ? "offer" : "offers"} awaiting review, ${accepted} accepted (waiting for tenant confirmation), and ${confirmed} confirmed ${confirmed === 1 ? "booking" : "bookings"}.`;
    dataCards.push(
      { label: "Pending offers", value: pending },
      { label: "Accepted offers", value: accepted },
      { label: "Confirmed deals", value: confirmed },
    );
    scopeList.filter((p) => p.deals.pending > 0 || p.deals.confirmed > 0).forEach((p) => {
      highlights.push(`${p.title}: ${p.deals.pending} pending · ${p.deals.confirmed} confirmed.`);
    });
  } else if (wantsRevenue) {
    const rev = target ? target.estimatedMonthlyRevenue : totals.estimatedMonthlyRevenue;
    answer = `Estimated monthly revenue from currently occupied beds/units across ${scopeLabel} is ₹${Number(rev).toLocaleString("en-IN")}/month.`;
    dataCards.push(
      { label: "Est. monthly revenue", value: `₹${Number(rev).toLocaleString("en-IN")}` },
      { label: "Occupied beds", value: target ? target.inventory.occupiedBeds : totals.occupiedBeds },
      { label: "Confirmed deals", value: target ? target.deals.confirmed : totals.confirmedDeals },
    );
  } else if (wantsRating) {
    const rated = [...scopeList].filter((p) => p.ratingCount > 0).sort((a, b) => b.ratingAverage - a.ratingAverage);
    if (!rated.length) {
      answer = `No tenant home ratings have been submitted yet for ${scopeLabel}.`;
    } else {
      const top = rated[0];
      answer = target
        ? `${target.title} is rated ${target.ratingAverage}/5 homes from ${target.ratingCount} ${target.ratingCount === 1 ? "review" : "reviews"}.`
        : `Your portfolio average rating is ${totals.averageRating}/5 homes across ${totals.totalRatings} reviews. Highest rated: ${top.title} (${top.ratingAverage}/5).`;
      dataCards.push(
        { label: "Avg rating", value: `${target ? target.ratingAverage : totals.averageRating}/5` },
        { label: "Total reviews", value: target ? target.ratingCount : totals.totalRatings },
        { label: "Top rated", value: top.title, sub: `${top.ratingAverage}/5` },
      );
    }
  } else {
    // General portfolio summary fallback.
    answer = `Snapshot for ${scopeLabel}: ${target ? target.views : totals.totalViews} views, `
      + `${target ? target.peopleReached : totals.uniquePeopleReached} renters reached, `
      + `${target ? target.deals.pending : totals.pendingOffers} pending offers, `
      + `${target ? target.inventory.emptyBeds : totals.emptyBeds} empty beds, and `
      + `${target ? target.inventory.emptyRooms : totals.emptyRooms} empty rooms`
      + ((target ? target.inventory.unassignedRooms : totals.unassignedRooms) > 0
        ? ` (${target ? target.inventory.unassignedRooms : totals.unassignedRooms} unassigned).`
        : ".");
    dataCards.push(
      { label: "Total views", value: target ? target.views : totals.totalViews },
      { label: "People messaged", value: target ? target.peopleReached : totals.uniquePeopleReached },
      { label: "Empty beds", value: target ? target.inventory.emptyBeds : totals.emptyBeds },
      { label: "Empty rooms", value: target ? target.inventory.emptyRooms : totals.emptyRooms },
    );
  }

  return {
    answer,
    dataCards,
    highlights: highlights.slice(0, 8),
    matchedProperty: target ? { _id: target._id, title: target.title } : null,
  };
};

const answerOwnerQuestion = async (question, insights) => {
  const ruleResult = answerOwnerQuestionRuleBased(question, insights);
  const aiUrl = String(process.env.AI_API_URL || "").trim();
  const aiKey = String(process.env.AI_API_KEY || "").trim();
  const aiModel = String(process.env.AI_MODEL || "gpt-4o-mini").trim();

  if (!aiUrl || !aiKey) {
    return {
      ...ruleResult,
      parserMode: "rule_based",
      aiConfigured: false,
      aiFallbackReason: null,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const compactSnapshot = {
      totals: insights.totals,
      properties: insights.properties.map((p) => ({
        title: p.title,
        propertyId: p.propertyId,
        type: p.propertyType,
        rent: p.rent,
        views: p.views,
        peopleReached: p.peopleReached,
        messagesReceived: p.messagesReceived,
        deals: p.deals,
        ratingAverage: p.ratingAverage,
        ratingCount: p.ratingCount,
        estimatedMonthlyRevenue: p.estimatedMonthlyRevenue,
        inventory: {
          totalRooms: p.inventory.totalRooms,
          emptyRooms: p.inventory.emptyRooms,
          unassignedRooms: p.inventory.unassignedRooms,
          partialRooms: p.inventory.partiallyOccupiedRooms,
          fullRooms: p.inventory.fullRooms,
          blockedRooms: p.inventory.blockedRooms,
          totalBeds: p.inventory.totalBeds,
          occupiedBeds: p.inventory.occupiedBeds,
          emptyBeds: p.inventory.emptyBeds,
          occupancyRate: p.inventory.occupancyRate,
          emptyRoomNumbers: p.inventory.emptyRoomNumbers,
          bySharing: p.inventory.bySharing,
        },
      })),
    };

    const response = await fetch(aiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aiKey}`,
      },
      body: JSON.stringify({
        model: aiModel,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "You are LetsRento Owner AI. Answer the property owner's question concisely (2-4 sentences) using ONLY the verified JSON data provided. Never invent numbers or facts. If a detail is missing, say so plainly.",
          },
          {
            role: "user",
            content: `Question: ${String(question).slice(0, 400)}\n\nVerified data:\n${JSON.stringify(compactSnapshot)}`,
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) throw new Error(`AI HTTP ${response.status}`);
    const payload = await response.json();
    const text = String(payload?.choices?.[0]?.message?.content || "").trim();
    if (!text) throw new Error("Empty AI reply");

    return {
      ...ruleResult,
      answer: text,
      parserMode: "ai",
      aiConfigured: true,
      aiFallbackReason: null,
    };
  } catch (error) {
    return {
      ...ruleResult,
      parserMode: "rule_based",
      aiConfigured: true,
      aiFallbackReason: error?.name === "AbortError" ? "AI timed out; used instant data answer." : "AI unavailable; used instant data answer.",
    };
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = {
  computeRoomStatsForProperty,
  buildOwnerInsights,
  answerOwnerQuestionRuleBased,
  answerOwnerQuestion,
};
