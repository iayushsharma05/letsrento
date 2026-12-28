import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { BusyLabel } from "../components/LoadingStates";
import { useLiveRefresh } from "../services/live";
import {
  addOfflinePgBooking,
  cancelOfflinePgBooking,
  getPgRoomInventory,
  renamePgRoom,
  setPgBedBlocked,
  setPgRoomBlocked,
} from "../services/propertyApi";
import "./PgRoomManagement.css";

const sharingTypes = [
  { value: "single", label: "Single sharing", capacity: 1 },
  { value: "double", label: "Double sharing", capacity: 2 },
  { value: "triple", label: "Triple sharing", capacity: 3 },
  { value: "quadruple", label: "Four sharing", capacity: 4 },
];

const activeBookings = (room) => (room.bookings || []).filter((booking) => booking.status === "active");

const availableBeds = (room, capacity = room.capacity) => {
  const occupied = new Set(activeBookings(room).map((booking) => Number(booking.bedNumber)));
  const blocked = new Set(room.blockedBeds || []);
  return Array.from({ length: capacity }, (_, index) => index + 1)
    .filter((bed) => !occupied.has(bed) && !blocked.has(bed));
};

const errorMessage = (error, fallback) => error.response?.data?.message || fallback;

export default function PgRoomManagement() {
  const { propertyId } = useParams();
  const [property, setProperty] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [sharingByRoom, setSharingByRoom] = useState({});
  const [editingRoom, setEditingRoom] = useState("");
  const [roomNameDraft, setRoomNameDraft] = useState("");

  const loadInventory = useCallback(async () => {
    setLoadError("");
    try {
      const selectedProperty = (await getPgRoomInventory(propertyId)).property;
      if (!selectedProperty) {
        setProperty(null);
        setLoadError("This PG listing was not found in your account.");
        return;
      }
      setProperty(selectedProperty);
    } catch (error) {
      setLoadError(errorMessage(error, "Could not load this PG's room inventory."));
    } finally {
      setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);
  useLiveRefresh(loadInventory, 4000);

  const rooms = property?.physicalRooms || [];
  const stats = useMemo(() => {
    return rooms.reduce((summary, room) => {
      const bookings = activeBookings(room);
      const openBeds = room.sharingType && !room.manualBlocked ? availableBeds(room).length : 0;
      const occupiedBedNumbers = new Set(bookings.map((booking) => Number(booking.bedNumber)));
      summary.total += 1;
      summary.online += bookings.filter((booking) => booking.source === "ONLINE").length;
      summary.offline += bookings.filter((booking) => booking.source === "OFFLINE").length;
      summary.totalBeds += room.sharingType ? room.capacity : 0;
      summary.occupiedBeds += bookings.length;
      summary.beds += openBeds;
      summary.blockedBeds += room.manualBlocked
        ? Math.max(0, room.capacity - bookings.length)
        : (room.blockedBeds || []).filter((bed) => !occupiedBedNumbers.has(Number(bed))).length;
      if (!room.sharingType) {
        if (room.manualBlocked) summary.full += 1;
        else summary.unassigned += 1;
      } else if (room.manualBlocked || openBeds === 0) summary.full += 1;
      else if (!bookings.length) summary.vacant += 1;
      else summary.partial += 1;
      return summary;
    }, {
      total: 0,
      vacant: 0,
      partial: 0,
      full: 0,
      beds: 0,
      totalBeds: 0,
      occupiedBeds: 0,
      blockedBeds: 0,
      unassigned: 0,
      online: 0,
      offline: 0,
    });
  }, [rooms]);
  const occupancyPercent = stats.totalBeds ? Math.round((stats.occupiedBeds / stats.totalBeds) * 100) : 0;

  const runAction = async (key, action, fallback) => {
    setBusyAction(key);
    try {
      const result = await action();
      setProperty(result.property);
      toast.success(result.message);
      return true;
    } catch (error) {
      toast.error(errorMessage(error, fallback));
      return false;
    } finally {
      setBusyAction("");
    }
  };

  const submitOfflineBooking = async (event, room, sharingType, bedNumber) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!window.confirm(`Add an offline occupant to room ${room.roomNumber}, bed ${bedNumber}?`)) return;
    const saved = await runAction(
      `${room.roomNumber}:booking`,
      () => addOfflinePgBooking(propertyId, {
        sharingType,
        roomNumber: room.roomNumber,
        bedNumber,
        occupantName: new FormData(form).get("occupantName"),
      }),
      "Could not add the offline occupant. Refresh the inventory and try again."
    );
    if (saved) form.reset();
  };

  const toggleRoomBlock = async (room) => {
    const blocked = !room.manualBlocked;
    const action = blocked ? "Block" : "Reopen";
    if (!window.confirm(`${action} room ${room.roomNumber}? Confirmed online bookings will remain unchanged.`)) return;
    await runAction(
      `${room.roomNumber}:room`,
      () => setPgRoomBlocked(propertyId, room.roomNumber, blocked),
      `Could not ${action.toLowerCase()} room ${room.roomNumber}. Refresh the inventory and try again.`
    );
  };

  const saveRoomName = async (event, room) => {
    event.preventDefault();
    const newRoomNumber = roomNameDraft.trim();
    if (!newRoomNumber) return toast.error("Enter a room number.");
    const saved = await runAction(
      `${room.roomNumber}:rename`,
      () => renamePgRoom(propertyId, room.roomNumber, newRoomNumber),
      "Could not rename this room. Refresh the inventory and try again."
    );
    if (saved) setEditingRoom("");
  };

  const toggleBedBlock = async (room, bedNumber) => {
    const blocked = !(room.blockedBeds || []).includes(bedNumber);
    const action = blocked ? "Block" : "Reopen";
    if (!window.confirm(`${action} room ${room.roomNumber}, bed ${bedNumber}? Confirmed bookings will remain unchanged.`)) return;
    await runAction(
      `${room.roomNumber}:bed:${bedNumber}`,
      () => setPgBedBlocked(propertyId, room.roomNumber, bedNumber, blocked),
      `Could not ${action.toLowerCase()} bed ${bedNumber}. Refresh the inventory and try again.`
    );
  };

  const removeOfflineBooking = async (room, booking) => {
    if (!window.confirm(`Remove the offline occupant from room ${room.roomNumber}, bed ${booking.bedNumber}?`)) return;
    await runAction(
      `${room.roomNumber}:cancel:${booking.bookingId}`,
      () => cancelOfflinePgBooking(propertyId, booking.bookingId),
      "Could not remove the offline occupant. Refresh the inventory and try again."
    );
  };

  if (loading) {
    return <main className="dashboard-page"><div className="container py-5"><div className="pg-rooms-loading" role="status">Loading room inventory…</div></div></main>;
  }

  if (loadError || !property) {
    return (
      <main className="dashboard-page">
        <div className="container py-5">
          <Link className="pg-rooms-back" to="/seller/properties"><i className="bi bi-arrow-left" /> My listings</Link>
          <section className="pg-rooms-empty">
            <i className="bi bi-exclamation-circle" />
            <h1>Room inventory unavailable</h1>
            <p>{loadError || "This PG listing could not be found."}</p>
            <div className="d-flex flex-wrap justify-content-center gap-2">
              <button type="button" className="btn btn-primary" onClick={() => { setLoading(true); loadInventory(); }}>Try again</button>
              <Link className="btn btn-outline-secondary" to="/seller/properties">Back to listings</Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="dashboard-page pg-rooms-page">
      <div className="container py-4 py-lg-5">
        <Link className="pg-rooms-back" to="/seller/properties"><i className="bi bi-arrow-left" /> My listings</Link>
        <header className="pg-rooms-header">
          <div className="pg-rooms-title">
            <span className="pg-rooms-kicker">PG inventory</span>
            <h1>{property.title}</h1>
            <p><i className="bi bi-geo-alt" /> {property.locality || property.address}{property.city ? `, ${property.city}` : ""}</p>
          </div>
          <div className="pg-rooms-header-actions">
            <Link className="btn btn-outline-secondary" to={`/seller/properties/${propertyId}/edit`}><i className="bi bi-pencil me-1" /> Edit listing</Link>
            <button type="button" className="btn btn-outline-primary" onClick={() => { setLoading(true); loadInventory(); }}><i className="bi bi-arrow-clockwise me-1" /> Refresh</button>
          </div>
        </header>

        <p className="pg-rooms-intro">
          New rooms stay unassigned until a booking is confirmed. Offline occupants share the same beds as online bookings.
        </p>

        <section className="pg-rooms-stats" aria-label="Room summary">
          {[
            ["Total rooms", stats.total, "bi-door-closed"],
            ["Vacant rooms", stats.vacant, "bi-door-open"],
            ["Vacant beds", stats.beds, "bi-check2-circle"],
            ["Occupied beds", stats.occupiedBeds, "bi-person-check"],
            ["Partially occupied", stats.partial, "bi-people"],
            ["Full or blocked", stats.full, "bi-lock"],
            ["Ready to assign", stats.unassigned, "bi-ui-checks"],
          ].map(([label, count, icon]) => (
            <article className="pg-rooms-stat" key={label}>
              <span className="pg-rooms-stat-icon"><i className={`bi ${icon}`} /></span>
              <span className="pg-rooms-stat-copy"><small>{label}</small><strong>{count}</strong></span>
            </article>
          ))}
        </section>

        <section className="pg-rooms-capacity" aria-label="Bed occupancy">
          <div className="pg-rooms-capacity-heading">
            <div><span>Assigned bed occupancy</span><strong>{stats.occupiedBeds} / {stats.totalBeds} beds</strong></div>
            <strong>{occupancyPercent}%</strong>
          </div>
          <div
            className="pg-rooms-capacity-track"
            role="progressbar"
            aria-label="Assigned bed occupancy"
            aria-valuemin="0"
            aria-valuemax={stats.totalBeds}
            aria-valuenow={stats.occupiedBeds}
            aria-valuetext={`${stats.occupiedBeds} of ${stats.totalBeds} assigned beds occupied`}
          >
            <span style={{ width: `${occupancyPercent}%` }} />
          </div>
          <p>{stats.beds} vacant beds · {stats.blockedBeds} blocked beds · unassigned rooms are shown separately</p>
        </section>

        <div className="pg-rooms-occupancy">
          <span><i className="bi bi-globe2" /> {stats.online} online occupants</span>
          <span><i className="bi bi-person" /> {stats.offline} offline occupants</span>
          {stats.unassigned > 0 && <span><i className="bi bi-info-circle" /> {stats.unassigned} rooms ready for a sharing type</span>}
        </div>

        {stats.unassigned > 0 && <div className="pg-rooms-note">
          <i className="bi bi-lightbulb" />
          <p>You can add offline occupants before the first online booking. Choose a sharing type in any unassigned room’s form below; online bookings assign a type automatically.</p>
        </div>}

        <section className="pg-room-list" aria-label="Rooms">
          {rooms.map((room) => {
            const bookings = activeBookings(room);
            const selectedType = room.sharingType || sharingByRoom[room.roomNumber] || "single";
            const capacity = room.sharingType ? room.capacity : sharingTypes.find((type) => type.value === selectedType).capacity;
            const openBeds = room.manualBlocked ? [] : availableBeds(room, capacity);
            const typeLabel = sharingTypes.find((type) => type.value === room.sharingType)?.label || "Unassigned";
            const status = room.manualBlocked ? "Blocked" : !room.sharingType ? "Unassigned" : openBeds.length === 0 ? "Full" : bookings.length ? "Partially occupied" : "Vacant";
            const statusClass = room.manualBlocked || status === "Full"
              ? "is-full"
              : status === "Unassigned" ? "is-unassigned" : bookings.length ? "is-partial" : "is-vacant";
            const roomBusy = busyAction === `${room.roomNumber}:room`;
            const bookingBusy = busyAction === `${room.roomNumber}:booking`;

            return (
              <article className={`pg-room-card${room.manualBlocked ? " is-blocked" : ""}`} key={room._id || room.roomNumber}>
                <header className="pg-room-card-header">
                  <div className="pg-room-number">
                    <span className="pg-room-door"><i className="bi bi-door-closed" /></span>
                    <div><span>Room</span><h2>{room.roomNumber}</h2></div>
                  </div>
                  <span className={`pg-room-status ${statusClass}`}>{status}</span>
                </header>

                {editingRoom === room.roomNumber ? (
                  <form className="pg-room-rename" onSubmit={(event) => saveRoomName(event, room)}>
                    <label htmlFor={`room-number-${room.roomNumber}`}>New room number</label>
                    <input
                      id={`room-number-${room.roomNumber}`}
                      value={roomNameDraft}
                      maxLength={30}
                      onChange={(event) => setRoomNameDraft(event.target.value)}
                      required
                    />
                    <button className="btn btn-sm btn-primary" disabled={busyAction === `${room.roomNumber}:rename`}>
                      <BusyLabel busy={busyAction === `${room.roomNumber}:rename`} label="Saving…">Save</BusyLabel>
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditingRoom("")}>Cancel</button>
                  </form>
                ) : <button
                  type="button"
                  className="pg-room-rename-trigger"
                  onClick={() => {
                    setRoomNameDraft(room.roomNumber);
                    setEditingRoom(room.roomNumber);
                  }}
                >
                  <i className="bi bi-pencil me-1" /> Rename room
                </button>}

                <div className="pg-room-facts">
                  <div><span>Sharing</span><strong>{typeLabel}</strong></div>
                  <div><span>Occupied</span><strong>{room.sharingType ? `${bookings.length} / ${room.capacity}` : "0 / —"}</strong></div>
                  <div><span>Available beds</span><strong>{room.sharingType ? openBeds.length : "Assign sharing"}</strong></div>
                  <div><span>Online / offline</span><strong>
                    {bookings.filter((booking) => booking.source === "ONLINE").length} / {bookings.filter((booking) => booking.source === "OFFLINE").length}
                  </strong></div>
                </div>

                {room.capacity > 0 && <div className="pg-room-beds" aria-label={`Beds in room ${room.roomNumber}`}>
                  {Array.from({ length: room.capacity }, (_, index) => index + 1).map((bed) => {
                    const booking = bookings.find((item) => Number(item.bedNumber) === bed);
                    const blocked = (room.blockedBeds || []).includes(bed);
                    return (
                      <div className={`pg-room-bed${booking ? " is-occupied" : blocked ? " is-blocked" : ""}`} key={bed}>
                        <div className="pg-room-bed-copy">
                          <strong>Bed {bed}</strong>
                          <span>{booking
                            ? `${booking.source === "ONLINE" ? "Online" : "Offline"}${booking.occupantName ? ` · ${booking.occupantName}` : ""}`
                            : blocked ? "Blocked" : "Available"}</span>
                        </div>
                        {!booking && !room.manualBlocked && <button
                          type="button"
                          className="pg-room-bed-action"
                          disabled={busyAction === `${room.roomNumber}:bed:${bed}`}
                          onClick={() => toggleBedBlock(room, bed)}
                        >
                          {blocked ? "Reopen" : "Block"}
                        </button>}
                      </div>
                    );
                  })}
                </div>}

                {!room.manualBlocked && openBeds.length > 0 && <form className="pg-offline-form" onSubmit={(event) => submitOfflineBooking(event, room, selectedType, Number(new FormData(event.currentTarget).get("bedNumber")))}>
                  <div className="pg-offline-form-heading">
                    <strong><i className="bi bi-person-plus" /> Add offline occupant</strong>
                    <span>Updates this room's shared availability</span>
                  </div>
                  <div className="pg-offline-form-controls">
                    {!room.sharingType && <label>
                      Sharing type
                      <select value={selectedType} onChange={(event) => setSharingByRoom((current) => ({ ...current, [room.roomNumber]: event.target.value }))}>
                        {sharingTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                      </select>
                    </label>}
                    <label>
                      Available bed
                      <select name="bedNumber" defaultValue={openBeds[0]} key={`${room.roomNumber}:${room.capacity}:${openBeds.join(",")}`} required>
                        {openBeds.map((bed) => <option key={bed} value={bed}>Bed {bed}</option>)}
                      </select>
                    </label>
                    <label className="pg-offline-name">
                      Tenant name <span>(optional)</span>
                      <input name="occupantName" placeholder="Enter tenant name" maxLength="120" />
                    </label>
                    <button className="btn btn-primary" disabled={bookingBusy}>
                      <BusyLabel busy={bookingBusy} label="Adding…"><i className="bi bi-plus-lg me-1" /> Add occupant</BusyLabel>
                    </button>
                  </div>
                </form>}

                {room.bookings?.some((booking) => booking.source === "OFFLINE" && booking.status === "cancelled") && <details className="pg-room-history">
                  <summary>Offline booking history</summary>
                  {room.bookings.filter((booking) => booking.source === "OFFLINE" && booking.status === "cancelled").map((booking) => (
                    <p key={booking.bookingId}>Cancelled · bed {booking.bedNumber}{booking.occupantName ? ` · ${booking.occupantName}` : ""}</p>
                  ))}
                </details>}

                <footer className="pg-room-actions">
                  {bookings.filter((booking) => booking.source === "OFFLINE").map((booking) => (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-danger"
                      key={booking.bookingId}
                      disabled={busyAction === `${room.roomNumber}:cancel:${booking.bookingId}`}
                      onClick={() => removeOfflineBooking(room, booking)}
                    >
                      <BusyLabel busy={busyAction === `${room.roomNumber}:cancel:${booking.bookingId}`} label="Removing…">
                        <i className="bi bi-person-dash me-1" /> Remove {booking.occupantName || `bed ${booking.bedNumber}`}
                      </BusyLabel>
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`btn btn-sm ${room.manualBlocked ? "btn-outline-success" : "btn-outline-secondary"}`}
                    disabled={roomBusy}
                    onClick={() => toggleRoomBlock(room)}
                  >
                    <BusyLabel busy={roomBusy} label="Updating…">
                      <i className={`bi ${room.manualBlocked ? "bi-unlock" : "bi-lock"} me-1`} />
                      {room.manualBlocked ? "Reopen room" : "Block entire room"}
                    </BusyLabel>
                  </button>
                </footer>
              </article>
            );
          })}
        </section>
      </div>
    </main>
  );
}
