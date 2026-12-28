import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { getProperty, updateProperty } from "../services/propertyApi";
import { propertyAmenities } from "./OwnerProperties";
import { BusyLabel, SkeletonForm } from "../components/LoadingStates";

const propertyTypes = ["Home", "PG", "Flat", "Independent House", "Apartment", "Hostel", "Private Room", "Shared Room", "Studio Apartment", "Villa"];
const pgSharingTypes = [
  { value: "single", label: "Single sharing" },
  { value: "double", label: "Double sharing" },
  { value: "triple", label: "Three sharing" },
  { value: "quadruple", label: "Four sharing" },
];
const emptyPgCapacities = [3, 4].map((capacity) => ({ capacity, totalRooms: "" }));
const emptyPgSharingRates = pgSharingTypes.map(({ value: sharing }) => ({ sharing, rent: "" }));
const emptyPgRoomTypes = pgSharingTypes.map(({ value: sharingType }) => ({
  sharingType,
  rent: "",
  airConditioning: false,
  wifi: false,
  furnishing: "Unfurnished",
  foodAvailable: false,
  additionalFacilities: "",
}));

const EditProperty = () => {
  const { propertyId } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setForm(null);
    getProperty(propertyId)
      .then(({ property }) => {
        if (!active) return;
        setForm({
          title: property.title || "",
          propertyType: property.propertyType || "Flat",
          roomTypesMode: property.roomTypes?.length > 0,
          pgTotalRooms: String(property.pgTotalRooms
            || property.physicalRooms?.length
            || property.roomCapacities?.reduce((sum, room) => sum + room.totalRooms, 0)
            || property.roomOptions?.reduce((sum, room) => sum + room.totalRooms, 0)
            || ""),
          configuration: property.configuration || "1BHK",
          city: property.city || "",
          address: property.address || "",
          rent: String(property.rent ?? ""),
          securityDeposit: String(property.securityDeposit ?? 0),
          bathrooms: String(property.bathrooms ?? ""),
          availableFrom: property.availableFrom ? new Date(property.availableFrom).toISOString().slice(0, 10) : "",
          description: property.description || "",
          furnishing: property.furnishing || "Unfurnished",
          amenities: property.amenities || [],
          latitude: property.location?.coordinates?.[1] != null ? String(property.location.coordinates[1]) : "",
          longitude: property.location?.coordinates?.[0] != null ? String(property.location.coordinates[0]) : "",
          formattedAddress: property.formattedAddress || property.address || "",
          googlePlaceId: property.googlePlaceId || "",
          locationSharing: property.locationSharing || "approximate",
          roomCapacities: emptyPgCapacities.map((room) => {
            const existing = property.roomCapacities?.find((item) => item.capacity === room.capacity);
            return existing ? { ...room, totalRooms: String(existing.totalRooms) } : room;
          }),
          sharingRates: emptyPgSharingRates.map((option) => {
            const existing = property.sharingRates?.find((item) => item.sharing === option.sharing)
              || property.roomOptions?.find((item) => item.sharing === option.sharing);
            return existing ? { ...option, rent: String(existing.rent) } : option;
          }),
          roomTypes: emptyPgRoomTypes.map((roomType) => {
            const existing = property.roomTypes?.find((item) => item.sharingType === roomType.sharingType);
            const existingRate = property.sharingRates?.find((option) => option.sharing === roomType.sharingType)
              || property.roomOptions?.find((option) => option.sharing === roomType.sharingType);
            return existing ? {
              ...roomType,
              ...existing,
              rent: String(existing.rent),
              securityDeposit: String(existing.securityDeposit ?? 0),
            } : existingRate ? { ...roomType, rent: String(existingRate.rent) } : roomType;
          }),
        });
      })
      .catch(() => {
        if (active) toast.error("Could not load this property.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [propertyId]);

  const updateField = (event) => {
    setForm((current) => ({
      ...current,
      [event.target.name]: event.target.value,
      ...(event.target.name === "propertyType" && event.target.value === "PG" && current.propertyType !== "PG"
        ? { roomTypesMode: true }
        : {}),
    }));
  };

  const toggleAmenity = (amenity) => {
    setForm((current) => ({
      ...current,
      amenities: current.amenities.includes(amenity)
        ? current.amenities.filter((item) => item !== amenity)
        : [...current.amenities, amenity],
    }));
  };

  const submit = async (event) => {
    event.preventDefault();
    try {
      setSaving(true);
      const payload = {
        ...form,
        amenities: form.amenities.filter((amenity) => amenity !== "Swimming pool"
          && (form.propertyType !== "PG" || !["Furnished", "Semi-furnished"].includes(amenity))),
        rent: Number(form.rent),
        securityDeposit: Number(form.securityDeposit || 0),
        bathrooms: Number(form.bathrooms),
        bedrooms: form.configuration === "1RK" ? 1 : Number(form.configuration.slice(0, 1)),
        availableFrom: form.availableFrom || null,
      };
      if (form.propertyType === "PG") {
        if (form.roomTypesMode) {
          if (!Number.isInteger(Number(form.pgTotalRooms)) || Number(form.pgTotalRooms) < 1) {
            toast.error("Enter the total number of PG rooms.");
            return;
          }
          if (form.roomTypes.some((roomType) => !Number(roomType.rent) || Number(roomType.rent) < 1)) {
            toast.error("Enter monthly rent for Single, Double, Triple, and Four-sharing.");
            return;
          }
          payload.pgTotalRooms = Number(form.pgTotalRooms);
          payload.bedrooms = Number(form.pgTotalRooms);
          payload.roomTypes = form.roomTypes.map((roomType) => ({
            sharingType: roomType.sharingType,
            rent: Number(roomType.rent),
            securityDeposit: Number(form.securityDeposit || 0),
            airConditioning: Boolean(roomType.airConditioning),
            wifi: Boolean(roomType.wifi),
            furnishing: roomType.furnishing || "Unfurnished",
            foodAvailable: Boolean(roomType.foodAvailable),
            additionalFacilities: roomType.additionalFacilities || "",
            photos: roomType.photos || [],
          }));
        } else {
          const activeCapacities = form.roomCapacities.filter((room) => Number(room.totalRooms) > 0);
          if (!activeCapacities.length || form.sharingRates.some((option) => !Number(option.rent) || Number(option.rent) < 1)) {
            toast.error("Add at least one 3- or 4-person PG room and enter all four sharing rents.");
            return;
          }
          payload.roomCapacities = activeCapacities.map((room) => ({
            capacity: Number(room.capacity),
            totalRooms: Number(room.totalRooms),
          }));
          payload.sharingRates = form.sharingRates.map((option) => ({ ...option, rent: Number(option.rent) }));
          payload.rent = Math.min(...payload.sharingRates.map((option) => option.rent));
        }
      }
      const response = await updateProperty(propertyId, payload);
      if (response.noChanges) toast("No property details changed.");
      else if (response.notificationWarning) toast.error(response.notificationWarning);
      else if (response.notifiedCount) toast.success(`Property updated. ${response.notifiedCount} interested renter(s) notified.`);
      else toast.success("Property details updated.");
      navigate("/seller/properties");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update this property.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <main className="dashboard-page"><div className="container py-5"><div className="skeleton skeleton-title mb-4" /><SkeletonForm fields={7} /></div></main>;
  }
  if (!form) {
    return <main className="dashboard-page"><div className="container py-5"><h1>Listing unavailable</h1><Link to="/seller/properties">Back to your listings</Link></div></main>;
  }

  return (
    <main className="dashboard-page edit-property-page">
      <div className="container py-5">
        <Link className="property-back-link" to="/seller/properties"><i className="bi bi-arrow-left" /> Back to your listings</Link>
        <p className="eyebrow">Owner workspace</p>
        <h1>Edit property</h1>
        <p className="edit-property-lead">People who have messaged you about this listing will be notified after you save changes.</p>
        <form className="property-form edit-property-form" onSubmit={submit}>
          <fieldset disabled={saving}>
            <label>Property title<input required name="title" value={form.title} onChange={updateField} /></label>
            <div className="form-row">
              <label>Property type<select name="propertyType" value={form.propertyType} onChange={updateField}>{propertyTypes.map((item) => <option key={item}>{item}</option>)}</select></label>
              {form.propertyType !== "PG" && <label>Configuration<select name="configuration" value={form.configuration} onChange={updateField}>{["1RK", "1BHK", "2BHK", "3BHK", "4BHK"].map((item) => <option key={item}>{item}</option>)}</select></label>}
            </div>
            {form.propertyType === "PG" && <fieldset className="listing-choice-fieldset">
              <legend>{form.roomTypesMode ? "PG rooms and sharing rents" : "Legacy room capacity inventory"}</legend>
              {form.roomTypesMode ? <>
                <p className="small text-secondary">Sharing is assigned when a booking is confirmed. Occupied, manually blocked, or historically booked rooms cannot be removed.</p>
                <label>Total number of rooms<input type="number" min="1" step="1" value={form.pgTotalRooms} onChange={(event) => setForm((current) => ({ ...current, pgTotalRooms: event.target.value }))} required /></label>
                <label>Furnishing<select name="furnishing" value={form.furnishing} onChange={updateField}>
                  <option value="Fully furnished">Furnished</option><option>Semi-furnished</option><option>Unfurnished</option>
                </select></label>
                {pgSharingTypes.map(({ value, label }) => {
                  const roomType = form.roomTypes.find((item) => item.sharingType === value);
                  return <fieldset className="listing-choice-fieldset" key={value}>
                    <legend>{label}</legend>
                    <label>Rent per person / month (₹)<input type="number" min="1" step="1" value={roomType.rent} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, rent: event.target.value } : item) }))} required /></label>
                    {roomType.photos?.length > 0 && <div className="d-flex flex-wrap gap-2">{roomType.photos.map((photo) => <img className="pg-room-type-photo" key={photo} src={photo} alt={`${label} room`} />)}</div>}
                  </fieldset>;
                })}
              </> : <>
              <p className="small text-secondary">This older PG uses legacy room counts. Switch to room-based inventory to assign numbered rooms when bookings are confirmed. Existing active legacy bookings must be resolved before conversion.</p>
              <button type="button" className="btn btn-outline-primary btn-sm mb-3" onClick={() => setForm((current) => ({ ...current, roomTypesMode: true }))}>Set up room-based inventory</button>
              <p className="small text-secondary">A physical room stays available until its selected sharing arrangement is full. Do not reduce a room count below booked or partially occupied rooms.</p>
              {form.roomCapacities.map((room) => <label key={room.capacity}>{room.capacity}-person room count<input type="number" min="0" step="1" value={room.totalRooms} onChange={(event) => setForm((current) => ({ ...current, roomCapacities: current.roomCapacities.map((item) => item.capacity === room.capacity ? { ...item, totalRooms: event.target.value } : item) }))} /></label>)}
              <p className="small text-secondary mt-3 mb-2">Monthly rent per renter, based on the number of people sharing.</p>
              {pgSharingTypes.map(({ value, label }) => {
                const option = form.sharingRates.find((room) => room.sharing === value);
                return <label key={value}>{label} rent / person / month (₹)<input type="number" min="1" step="1" value={option.rent} onChange={(event) => setForm((current) => ({ ...current, sharingRates: current.sharingRates.map((room) => room.sharing === value ? { ...room, rent: event.target.value } : room) }))} /></label>;
              })}
              </>}
            </fieldset>}
            <div className="form-row">
              <label>City<input required name="city" value={form.city} onChange={updateField} /></label>
              <label>Property address<input required name="address" value={form.address} onChange={updateField} /></label>
            </div>
            <fieldset className="listing-choice-fieldset">
              <legend>Exact property location</legend>
              <div className="form-row">
                <label>Latitude<input type="number" min="-90" max="90" step="any" name="latitude" value={form.latitude} onChange={updateField} /></label>
                <label>Longitude<input type="number" min="-180" max="180" step="any" name="longitude" value={form.longitude} onChange={updateField} /></label>
              </div>
              <label>Google formatted address<input name="formattedAddress" value={form.formattedAddress} onChange={updateField} /></label>
              <label>Google Place ID<input name="googlePlaceId" value={form.googlePlaceId} onChange={updateField} /></label>
              <label>Location sharing
                <select name="locationSharing" value={form.locationSharing} onChange={updateField}>
                  <option value="exact">Share exact location</option>
                  <option value="approximate">Share approximate location</option>
                  <option value="hidden">Hide exact location</option>
                </select>
              </label>
              <p className="small text-secondary">Approximate and hidden locations are sanitized in public property responses.</p>
            </fieldset>
            <div className="form-row">
              {form.propertyType !== "PG" && <label>Monthly rent<input required min="0" type="number" name="rent" value={form.rent} onChange={updateField} /></label>}
              <label>Security deposit<input min="0" type="number" name="securityDeposit" value={form.securityDeposit} onChange={updateField} /></label>
            </div>
            <div className="form-row">
              <label>Bathrooms<input required min="0" type="number" name="bathrooms" value={form.bathrooms} onChange={updateField} /></label>
              <label>Move-in date<input type="date" name="availableFrom" value={form.availableFrom} onChange={updateField} /></label>
            </div>
            <label>Description<textarea required name="description" value={form.description} onChange={updateField} /></label>
            <label>Amenities &amp; features</label>
            <div className="listing-choice-buttons amenity-choice-buttons">
              {propertyAmenities.filter(({ label }) => form.propertyType !== "PG" || !["Furnished", "Semi-furnished"].includes(label)).map(({ label, icon }) => (
                <button type="button" className={form.amenities.includes(label) ? "active" : ""} key={label} onClick={() => toggleAmenity(label)} aria-pressed={form.amenities.includes(label)}>
                  <i className={`bi ${icon}`} /> {label}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="edit-property-actions">
            <Link className="btn btn-light" to="/seller/properties">Cancel</Link>
            <button className="btn btn-primary" disabled={saving}><BusyLabel busy={saving} label="Saving changes…">Save changes</BusyLabel></button>
          </div>
        </form>
      </div>
    </main>
  );
};

export default EditProperty;
