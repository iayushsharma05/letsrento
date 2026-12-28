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
  totalRooms: "",
  rent: "",
  securityDeposit: "0",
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
  const [roomPhotosBySharing, setRoomPhotosBySharing] = useState({});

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
          configuration: property.configuration || "1BHK",
          city: property.city || "",
          address: property.address || "",
          rent: String(property.rent ?? ""),
          securityDeposit: String(property.securityDeposit ?? 0),
          bathrooms: String(property.bathrooms ?? ""),
          availableFrom: property.availableFrom ? new Date(property.availableFrom).toISOString().slice(0, 10) : "",
          description: property.description || "",
          amenities: property.amenities || [],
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
            return existing ? {
              ...roomType,
              ...existing,
              totalRooms: String(existing.totalRooms),
              rent: String(existing.rent),
              securityDeposit: String(existing.securityDeposit ?? 0),
            } : roomType;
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
        rent: Number(form.rent),
        securityDeposit: Number(form.securityDeposit || 0),
        bathrooms: Number(form.bathrooms),
        bedrooms: form.configuration === "1RK" ? 1 : Number(form.configuration.slice(0, 1)),
        availableFrom: form.availableFrom || null,
      };
      if (form.propertyType === "PG") {
        if (form.roomTypesMode) {
          const activeTypes = form.roomTypes.filter((roomType) => Number(roomType.totalRooms) > 0);
          if (!activeTypes.length || activeTypes.some((roomType) => !Number(roomType.rent) || Number(roomType.rent) < 1)) {
            toast.error("Add at least one PG room type and a monthly rent for each type with rooms.");
            return;
          }
          payload.roomTypes = form.roomTypes.map((roomType) => ({
            ...roomType,
            totalRooms: Number(roomType.totalRooms || 0),
            rent: Number(roomType.rent || 0),
            securityDeposit: Number(roomType.securityDeposit || 0),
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
      const hasRoomPhotos = Object.values(roomPhotosBySharing).some((photos) => photos.length);
      let updatePayload = payload;
      if (hasRoomPhotos && form.propertyType === "PG" && form.roomTypesMode) {
        updatePayload = new FormData();
        Object.entries(payload).forEach(([key, value]) => {
          if (key === "roomTypesMode") return;
          updatePayload.append(key, value == null ? "" : Array.isArray(value) ? JSON.stringify(value) : String(value));
        });
        Object.entries(roomPhotosBySharing).filter(([sharingType]) =>
          Number(form.roomTypes.find((roomType) => roomType.sharingType === sharingType)?.totalRooms) > 0
        ).forEach(([sharingType, photos]) => {
          photos.forEach((photo) => {
            updatePayload.append("roomPhotos", photo);
            updatePayload.append("roomPhotoSharingTypes", sharingType);
          });
        });
      }
      const response = await updateProperty(propertyId, updatePayload);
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
              <legend>{form.roomTypesMode ? "Room types and inventory" : "Legacy room capacity inventory"}</legend>
              {form.roomTypesMode ? <>
                <p className="small text-secondary">Room numbers stay stable. Occupied rooms cannot be removed or reduced below their active bookings.</p>
                {pgSharingTypes.map(({ value, label }, index) => {
                  const roomType = form.roomTypes.find((item) => item.sharingType === value);
                  return <fieldset className="listing-choice-fieldset" key={value}>
                    <legend>{label} · capacity {index + 1}</legend>
                    <div className="form-row">
                      <label>Number of rooms<input type="number" min="0" step="1" value={roomType.totalRooms} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, totalRooms: event.target.value } : item) }))} /></label>
                      <label>Rent per person / month (₹)<input type="number" min="1" step="1" value={roomType.rent} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, rent: event.target.value } : item) }))} /></label>
                      <label>Security deposit (₹)<input type="number" min="0" step="1" value={roomType.securityDeposit} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, securityDeposit: event.target.value } : item) }))} /></label>
                    </div>
                    <div className="d-flex flex-wrap gap-3">
                      {[
                        ["airConditioning", "AC"],
                        ["wifi", "Wi-Fi"],
                        ["foodAvailable", "Food available"],
                      ].map(([field, caption]) => <label className="form-check-label" key={field}>
                        <input className="form-check-input me-1" type="checkbox" checked={roomType[field]} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, [field]: event.target.checked } : item) }))} />
                        {caption}
                      </label>)}
                      <label>Furnishing<select value={roomType.furnishing} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, furnishing: event.target.value } : item) }))}>
                        <option>Furnished</option><option>Unfurnished</option>
                      </select></label>
                    </div>
                    <label>Additional facilities<input maxLength="500" value={roomType.additionalFacilities} onChange={(event) => setForm((current) => ({ ...current, roomTypes: current.roomTypes.map((item) => item.sharingType === value ? { ...item, additionalFacilities: event.target.value } : item) }))} /></label>
                    <label>Room photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={!Number(roomType.totalRooms)} onChange={(event) => setRoomPhotosBySharing((current) => ({ ...current, [value]: Array.from(event.target.files || []).slice(0, 5) }))} /></label>
                    {roomType.photos?.length > 0 && <div className="d-flex flex-wrap gap-2">{roomType.photos.map((photo) => <img className="pg-room-type-photo" key={photo} src={photo} alt={`${label} room`} />)}</div>}
                  </fieldset>;
                })}
              </> : <>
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
              {propertyAmenities.map(({ label, icon }) => (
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
