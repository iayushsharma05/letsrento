import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { bookPropertyOffline, createProperty, getMyProperties, repostProperty } from "../services/propertyApi";
import { reverseGeocode, searchLocations } from "../services/location";
import { useAuth } from "../context/AuthContext";
import PropertyPhotos from "../components/PropertyPhotos";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

const PropertyMap = lazy(() => import("../components/PropertyMap"));
const pgSharingTypes = [
  { value: "single", label: "Single sharing" },
  { value: "double", label: "Double sharing" },
  { value: "triple", label: "Three sharing" },
  { value: "quadruple", label: "Four sharing" },
];
const pgRoomCapacities = [3, 4];
const emptyPgCapacities = pgRoomCapacities.map((capacity) => ({ capacity, totalRooms: "" }));
const emptyPgSharingRates = pgSharingTypes.map(({ value: sharing }) => ({ sharing, rent: "" }));

export const propertyAmenities = [
  { label: "Wi-Fi", icon: "bi-wifi" },
  { label: "Lift", icon: "bi-arrow-up-down" },
  { label: "Parking", icon: "bi-p-circle" },
  { label: "Power backup", icon: "bi-lightning-charge" },
  { label: "24/7 security", icon: "bi-shield-check" },
  { label: "Furnished", icon: "bi-lamp" },
  { label: "Air conditioning", icon: "bi-snow" },
  { label: "Gym", icon: "bi-activity" },
  { label: "Swimming pool", icon: "bi-water" },
  { label: "Pet friendly", icon: "bi-heart" },
  { label: "Washing machine", icon: "bi-droplet" },
  { label: "Geyser", icon: "bi-thermometer-half" },
];

const emptyForm = {
  title: "",
  propertyType: "Flat",
  configuration: "1BHK",
  city: "",
  address: "",
  rent: "",
  securityDeposit: "0",
  bathrooms: "",
  availableFrom: "",
  description: "",
};

export const OwnerProperties = ({ mode = "listings" }) => {
  const { user } = useAuth();
  const [properties, setProperties] = useState([]);
  const [files, setFiles] = useState([]);
  const [location, setLocation] = useState({ latitude: "", longitude: "", locality: "", pinCode: "", label: "" });
  const [locationQuery, setLocationQuery] = useState("");
  const [locationResults, setLocationResults] = useState([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [selectingMapLocation, setSelectingMapLocation] = useState(false);
  const [locationStatus, setLocationStatus] = useState("Search for the property address or detect its location.");
  const [loadingListings, setLoadingListings] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [compressingImages, setCompressingImages] = useState(false);
  const [repostingId, setRepostingId] = useState("");
  const [bookingOfflineId, setBookingOfflineId] = useState("");
  const [previews, setPreviews] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [pgCapacities, setPgCapacities] = useState(emptyPgCapacities);
  const [pgSharingRates, setPgSharingRates] = useState(emptyPgSharingRates);
  const [selectedAmenities, setSelectedAmenities] = useState([]);
  const [createdPropertyId, setCreatedPropertyId] = useState("");
  const activeRole = user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role);
  const isOwnerMode = activeRole === "owner";

  const load = useCallback(async () => {
    try {
      const { properties: listings } = await getMyProperties();
      setProperties(listings);
    } finally {
      setLoadingListings(false);
    }
  }, []);

  useEffect(() => {
    if (mode === "listings") load().catch(() => toast.error("Could not load your properties"));
  }, [load, mode]);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  const hasLocation = location.latitude !== "" && location.longitude !== "";
  const mapLink = hasLocation
    ? `https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`
    : "";

  const update = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  const applyLocation = (result) => {
    const address = result.address || {};
    const city = address.city || address.town || address.village || address.municipality || address.county || "";
    const locality = address.suburb || address.neighbourhood || address.city_district || address.hamlet || "";
    setLocation({
      latitude: String(result.latitude),
      longitude: String(result.longitude),
      locality,
      pinCode: address.postcode || "",
      label: result.label || "Selected map pin",
    });
    setForm((current) => ({
      ...current,
      ...(result.label ? { address: result.label } : {}),
      ...(city ? { city } : {}),
    }));
    setLocationStatus(result.label ? `Selected: ${result.label}` : "Location pin selected. Add the property address and city below.");
    setLocationResults([]);
  };

  const searchPropertyLocation = async () => {
    const query = locationQuery.trim();
    if (!query) {
      setLocationStatus("Enter an address, area, or landmark to search.");
      return;
    }
    try {
      setSearchingLocation(true);
      setLocationResults([]);
      setLocationStatus("Searching locations…");
      const results = await searchLocations(query);
      setLocationResults(results);
      setLocationStatus(results.length ? "Choose the matching property location." : "No matching location found. Try a more specific search.");
    } catch {
      setLocationStatus("Location search failed. Try again or select the pin on the map.");
    } finally {
      setSearchingLocation(false);
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("Location access is unavailable in this browser. Search for the property or select it on the map.");
      return;
    }
    setDetectingLocation(true);
    setLocationStatus("Detecting your location…");
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const result = await reverseGeocode(coords.latitude, coords.longitude);
        applyLocation({ ...result, latitude: coords.latitude, longitude: coords.longitude });
      } catch {
        applyLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationStatus("Location detected. Add the street address and city, then check the pin.");
      } finally {
        setDetectingLocation(false);
      }
    }, (error) => {
      setDetectingLocation(false);
      setLocationStatus(error.code === error.PERMISSION_DENIED
        ? "Location permission was denied. Search for the property or select it on the map."
        : "Could not detect your location. Search for the property or select it on the map.");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  };

  const selectMapLocation = async ({ latitude, longitude }) => {
    setSelectingMapLocation(true);
    setLocation((current) => ({ ...current, latitude: String(latitude), longitude: String(longitude), label: "Selected map pin" }));
    setLocationStatus("Pin selected. Looking up the address…");
    try {
      const result = await reverseGeocode(latitude, longitude);
      applyLocation({ ...result, latitude, longitude });
    } catch {
      setLocation((current) => ({ ...current, latitude: String(latitude), longitude: String(longitude), label: "Selected map pin" }));
      setLocationStatus("Pin selected. Add the street address and city below.");
    } finally {
      setSelectingMapLocation(false);
    }
  };

  const toggleAmenity = (amenity) => {
    setSelectedAmenities((current) => current.includes(amenity)
      ? current.filter((item) => item !== amenity)
      : [...current, amenity]);
  };

  const handleRepost = async (propertyId) => {
    try {
      setRepostingId(propertyId);
      const result = await repostProperty(propertyId);
      setProperties((current) => current.map((property) => property._id === propertyId
        ? { ...property, ...result.property }
        : property));
      toast.success(result.message);
      if (result.notificationWarning) toast.error(result.notificationWarning);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not repost this property.");
    } finally {
      setRepostingId("");
    }
  };

  const handleBookOffline = async (propertyId) => {
    try {
      setBookingOfflineId(propertyId);
      const result = await bookPropertyOffline(propertyId);
      setProperties((current) => current.map((property) => property._id === propertyId
        ? { ...property, ...result.property }
        : property));
      toast.success(result.message);
      if (result.notificationWarning) toast.error(result.notificationWarning);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not mark this property booked offline.");
    } finally {
      setBookingOfflineId("");
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (publishing || compressingImages) return;
    if (!isOwnerMode) return toast.error("Switch to owner mode from your profile before posting.");
    if (!files.length) {
      event.currentTarget.querySelector("#choose-property-photos")?.focus();
      return toast.error("Add at least one property photo.");
    }
    if (!hasLocation) {
      event.currentTarget.querySelector(".location-search input")?.focus();
      return toast.error("Choose the property location using search, detect location, or the map.");
    }

    try {
      setPublishing(true);
      toast.dismiss("publish-property");
      const payload = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        if (form.propertyType === "PG" && key === "rent") return;
        if (value || !["availableFrom", "securityDeposit"].includes(key)) payload.append(key, value);
      });
      if (form.propertyType === "PG") {
        const activeCapacities = pgCapacities.filter((room) => Number(room.totalRooms) > 0);
        if (!activeCapacities.length || pgSharingRates.some((option) => !Number(option.rent) || Number(option.rent) < 1)) {
          setPublishing(false);
          return toast.error("Add at least one 3- or 4-person PG room and enter all four sharing rents.");
        }
        payload.append("roomCapacities", JSON.stringify(activeCapacities.map((room) => ({
          ...room,
          capacity: Number(room.capacity),
          totalRooms: Number(room.totalRooms),
        }))));
        payload.append("sharingRates", JSON.stringify(pgSharingRates.map((option) => ({
          ...option,
          rent: Number(option.rent),
        }))));
        payload.append("rent", String(Math.min(...pgSharingRates.map((option) => Number(option.rent)))));
      }
      payload.append("bedrooms", form.configuration === "1RK" ? "1" : form.configuration.slice(0, 1));
      payload.append("latitude", location.latitude);
      payload.append("longitude", location.longitude);
      if (location.locality) payload.append("locality", location.locality);
      if (location.pinCode) payload.append("pinCode", location.pinCode);
      selectedAmenities.forEach((amenity) => payload.append("amenities", amenity));
      files.forEach((file) => payload.append("images", file));
      const { property } = await createProperty(payload);
      setCreatedPropertyId(property.propertyId || property._id);
      setFiles([]);
      setForm(emptyForm);
      setPgCapacities(emptyPgCapacities);
      setPgSharingRates(emptyPgSharingRates);
      setLocation({ latitude: "", longitude: "", locality: "", pinCode: "", label: "" });
      setLocationQuery("");
      setSelectedAmenities([]);
      setLocationStatus("Search for the property address or detect its location.");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not publish. Your photos are still selected. Please retry.", { id: "publish-property" });
    } finally {
      setPublishing(false);
    }
  };

  const postForm = (
    <form className="property-form post-property-form" onSubmit={submit}>
      <fieldset disabled={publishing}>
        <label>
          Property title
          <input required name="title" value={form.title} onChange={update} placeholder="Sunny 2BHK apartment" />
        </label>
        <fieldset className="listing-choice-fieldset">
          <legend>Property type</legend>
          <div className="listing-choice-buttons">
            {["Home", "PG", "Flat"].map((type) => (
              <button type="button" className={form.propertyType === type ? "active" : ""} key={type} onClick={() => setForm((current) => ({ ...current, propertyType: type }))} aria-pressed={form.propertyType === type}>
                <i className={`bi ${type === "PG" ? "bi-people" : type === "Home" ? "bi-house-heart" : "bi-buildings"}`} /> {type}
              </button>
            ))}
          </div>
        </fieldset>
        {form.propertyType === "PG" ? (
          <fieldset className="listing-choice-fieldset">
            <legend>Physical rooms and their capacity</legend>
            <p className="small text-secondary">Enter how many physical rooms can hold 3 or 4 people. A room stays available until its selected sharing arrangement is full.</p>
            {pgCapacities.map(({ capacity }) => {
              const room = pgCapacities.find((item) => item.capacity === capacity);
              return <label key={capacity}>{capacity}-person room count<input type="number" min="0" step="1" value={room.totalRooms} onChange={(event) => setPgCapacities((current) => current.map((item) => item.capacity === capacity ? { ...item, totalRooms: event.target.value } : item))} /></label>;
            })}
            <p className="small text-secondary mt-3 mb-2">Set the monthly rent per renter for each sharing arrangement.</p>
            {pgSharingTypes.map(({ value, label }) => {
              const option = pgSharingRates.find((item) => item.sharing === value);
              return <label key={value}>{label} rent / person / month (₹)<input type="number" min="1" step="1" value={option.rent} onChange={(event) => setPgSharingRates((current) => current.map((item) => item.sharing === value ? { ...item, rent: event.target.value } : item))} /></label>;
            })}
          </fieldset>
        ) : (
        <label>
          Room configuration
          <select required name="configuration" value={form.configuration} onChange={update}>
            {["1RK", "1BHK", "2BHK", "3BHK", "4BHK"].map((configuration) => <option key={configuration} value={configuration}>{configuration}</option>)}
          </select>
        </label>
        )}
        <label>
          City
          <input required name="city" value={form.city} onChange={update} placeholder="Mumbai" />
        </label>
        <label>
          Property address
          <input required name="address" value={form.address} onChange={update} placeholder="Street, area, city" />
        </label>
        <div className="form-row">
          {form.propertyType !== "PG" && <label>Monthly rent<input required min="0" type="number" name="rent" value={form.rent} onChange={update} /></label>}
          <label>Bathrooms<input required min="0" type="number" name="bathrooms" value={form.bathrooms} onChange={update} /></label>
        </div>
        <div className="form-row">
          <label>Security deposit<input min="0" type="number" name="securityDeposit" value={form.securityDeposit} onChange={update} /></label>
          <label>Move-in date<input type="date" name="availableFrom" value={form.availableFrom} onChange={update} /></label>
        </div>
        <PropertyPhotos
          files={files}
          previews={previews}
          onChange={setFiles}
          preparing={compressingImages}
          onPreparing={setCompressingImages}
        />
        <section className="map-location-editor" aria-labelledby="map-location-title">
          <div className="d-flex justify-content-between align-items-start gap-2">
            <div>
              <h2 id="map-location-title">Property location</h2>
              <p>Search for the address, detect your current location, or tap the map to place the exact property pin.</p>
            </div>
            <button type="button" className="btn btn-sm btn-outline-primary flex-shrink-0" onClick={useCurrentLocation} disabled={detectingLocation}>
              <BusyLabel busy={detectingLocation} label="Detecting…"><i className="bi bi-crosshair me-1" /> Detect location</BusyLabel>
            </button>
          </div>
          <div className="location-search">
            <input
              aria-label="Search property location"
              value={locationQuery}
              onChange={(event) => setLocationQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  searchPropertyLocation();
                }
              }}
              placeholder="Search address, area, or landmark"
            />
            <button type="button" className="btn btn-primary" onClick={searchPropertyLocation} disabled={searchingLocation}>
              <BusyLabel busy={searchingLocation} label="Searching…"><i className="bi bi-search me-1" /> Search</BusyLabel>
            </button>
          </div>
          {locationResults.length > 0 && (
            <div className="location-search-results" role="listbox" aria-label="Location search results">
              {locationResults.map((result) => (
                <button type="button" role="option" aria-selected="false" key={`${result.latitude}-${result.longitude}`} onClick={() => applyLocation(result)}>
                  <i className="bi bi-geo-alt" /> {result.label}
                </button>
              ))}
            </div>
          )}
          <p className="location-status" aria-live="polite">
            {(searchingLocation || detectingLocation || selectingMapLocation) && <span className="spinner-border spinner-border-sm me-2" role="status" aria-label="Updating location" />}
            <i className="bi bi-geo-alt me-1" />{locationStatus}
          </p>
          {location.label && <p className="selected-location"><i className="bi bi-check-circle-fill me-1" />Selected property pin: {location.label}</p>}
          <Suspense fallback={<div className="property-map-frame map-empty ui-skeleton" aria-label="Loading map" />}>
            <PropertyMap
              latitude={location.latitude}
              longitude={location.longitude}
              onSelect={selectMapLocation}
            />
          </Suspense>
          <small>Location search by <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>.</small>
          {mapLink && <a className="map-open-link" href={mapLink} target="_blank" rel="noreferrer">Check this pin in Google Maps <i className="bi bi-box-arrow-up-right ms-1" /></a>}
        </section>
        <label>
          Description
          <textarea required name="description" value={form.description} onChange={update} placeholder="Describe the property, amenities and nearby landmarks." />
        </label>
        <fieldset className="listing-choice-fieldset amenities-fieldset">
          <legend>Amenities &amp; features</legend>
          <div className="listing-choice-buttons amenity-choice-buttons">
            {propertyAmenities.map(({ label, icon }) => (
              <button
                type="button"
                className={selectedAmenities.includes(label) ? "active" : ""}
                key={label}
                onClick={() => toggleAmenity(label)}
                aria-pressed={selectedAmenities.includes(label)}
              >
                <i className={`bi ${icon}`} /> {label}
              </button>
            ))}
          </div>
          <small>Select all features available at this property.</small>
        </fieldset>
      </fieldset>
      <button type="submit" className="signup-btn" disabled={publishing || compressingImages || !isOwnerMode}>
        <BusyLabel busy={publishing} label="Publishing property…">Publish property <i className="bi bi-arrow-right" /></BusyLabel>
      </button>
    </form>
  );

  const listingPreview = (
    <aside className="listing-live-preview">
      <p className="eyebrow">Preview</p>
      <h2>Your listing details</h2>
      <div className="listing-preview-image">
        {previews[0] ? <img src={previews[0]} alt="Selected property preview" /> : <i className="bi bi-house-door" />}
      </div>
      <span className="property-city">{form.city || "Your city"}</span>
      <h3>{form.title || "Property title"}</h3>
      <p className="listing-preview-config">{form.propertyType}{form.propertyType !== "PG" ? ` · ${form.configuration}` : ""}</p>
      <p className="listing-preview-address"><i className="bi bi-geo-alt me-1" />{form.address || "Property address"}</p>
      <div className="property-facts">
        {form.propertyType === "PG"
          ? pgCapacities.filter((room) => Number(room.totalRooms) > 0).map((room) => <span key={room.capacity}>{room.totalRooms} rooms · capacity {room.capacity}</span>)
          : <span>{form.configuration}</span>}
        <span>{form.bathrooms || "–"} Bathrooms</span>
        <span>{Number(form.securityDeposit) ? `₹${Number(form.securityDeposit).toLocaleString("en-IN")} deposit` : "No deposit"}</span>
        <span>{form.availableFrom ? `From ${new Date(`${form.availableFrom}T00:00:00`).toLocaleDateString("en-IN")}` : "Move-in immediately"}</span>
        {form.propertyType === "PG"
          ? pgSharingRates.filter((option) => Number(option.rent) > 0).map((option) => <strong key={option.sharing}>{pgSharingTypes.find((type) => type.value === option.sharing)?.label}: ₹{Number(option.rent).toLocaleString("en-IN")} / person / month</strong>)
          : <strong>{form.rent ? `₹${Number(form.rent).toLocaleString("en-IN")} / month` : "Monthly rent"}</strong>}
      </div>
      <p className="listing-preview-description">{form.description || "Your property description will appear here."}</p>
      {selectedAmenities.length > 0 && <div className="property-highlight-pills">{selectedAmenities.map((amenity) => <span key={amenity}>{amenity}</span>)}</div>}
      <small className="text-secondary">This preview is only visible to you while creating the listing.</small>
    </aside>
  );

  if (mode === "post" && createdPropertyId) {
    return (
      <main className="dashboard-page">
        <div className="container py-5">
          <section className="listing-published text-center mx-auto" role="status">
            <i className="bi bi-check-circle-fill" aria-hidden="true" />
            <h1>Property published</h1>
            <p>Property ID <strong>{createdPropertyId}</strong></p>
            <div className="d-flex flex-wrap justify-content-center gap-2">
              <Link className="btn btn-primary" to="/seller/properties">View my listings</Link>
              <button type="button" className="btn btn-outline-primary" onClick={() => setCreatedPropertyId("")}>Post another property</button>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="dashboard-page">
      <div className="container py-5">
        <p className="eyebrow">Owner workspace</p>
        <h1>{mode === "post" ? "Post a new listing" : "My listings"}</h1>
        {mode === "post" ? (
          <>
            {!isOwnerMode && <div className="alert alert-info mt-3">You are currently in tenant mode. <Link to="/profile" className="alert-link">Switch to owner mode</Link> to publish a property.</div>}
            <div className="post-property-layout">
              {postForm}
              {listingPreview}
            </div>
          </>
        ) : (
          <section className="my-listings-page">
            <header className="my-listings-header">
              <div>
                <p className="eyebrow">Owner workspace</p>
                <h2 className="my-properties-title">Your listings</h2>
                <p className="my-listings-count">{loadingListings
                  ? <span className="ui-skeleton dashboard-count-skeleton" role="status" aria-label="Loading listings" />
                  : `${properties.length} ${properties.length === 1 ? "property" : "properties"} listed`}</p>
              </div>
              <Link className="btn btn-primary" to="/seller/new-property"><i className="bi bi-plus-lg me-1" /> Add property</Link>
            </header>
            {loadingListings ? (
              <SkeletonRows count={4} className="owner-listing-skeleton" />
            ) : properties.length ? properties.map((property) => (
              <article className="my-property-card" key={property._id}>
                <Link className="my-property-image" to={`/properties/${property._id}`} aria-label={`View ${property.title}`}>
                  {property.images?.[0] ? <img src={property.images[0]} alt="" /> : <i className="bi bi-house-door" />}
                </Link>
                <div className="my-property-copy">
                  <div className="my-property-title-row">
                    <div>
                      <span className="property-city">{property.locality || property.city}</span>
                      <h3>{property.title}</h3>
                      <span className={`badge ${property.isAvailable ? "text-bg-success" : "text-bg-secondary"}`}>
                        {property.isAvailable ? "Available" : property.bookingStatus === "booked_offline" ? "Booked offline" : "Already booked"}
                      </span>
                    </div>
                    <strong className="my-property-price">₹{Number(property.rent).toLocaleString("en-IN")}<small> / month</small></strong>
                  </div>
                  <p>{property.city} · {property.configuration || `${property.bedrooms} bedrooms`} · {property.bathrooms} bathrooms</p>
                  <div className="my-property-facts">
                    {property.propertyType === "PG" && property.roomCapacities?.map((room) => (
                      <span key={room.capacity}>
                        {room.availableRooms}/{room.totalRooms} rooms not full · capacity {room.capacity}
                        {room.partialOccupancies?.map((partial) => (
                          <span key={partial.sharing}> · {partial.occupants}/{({ single: 1, double: 2, triple: 3, quadruple: 4 })[partial.sharing]} {partial.sharing} sharing filled</span>
                        ))}
                      </span>
                    ))}
                    <span><i className="bi bi-shield-check" /> Deposit ₹{Number(property.securityDeposit || 0).toLocaleString("en-IN")}</span>
                    <span><i className="bi bi-calendar-event" /> {property.availableFrom ? new Date(property.availableFrom).toLocaleDateString("en-IN") : "Available immediately"}</span>
                    {property.propertyId && <span><i className="bi bi-hash" /> {property.propertyId}</span>}
                  </div>
                  <div className="my-property-actions">
                    <Link className="btn btn-outline-primary btn-sm" to={`/seller/properties/${property._id}/edit`}><i className="bi bi-pencil me-1" /> Edit listing</Link>
                    <Link className="btn btn-light btn-sm" to={`/properties/${property._id}`}><i className="bi bi-eye me-1" /> View listing</Link>
                    <Link className="btn btn-light btn-sm" to="/messages/chat" state={{ propertyId: property._id }}><i className="bi bi-chat-dots me-1" /> Messages</Link>
                    {!property.isAvailable && (
                      <button type="button" className="btn btn-outline-success btn-sm" disabled={repostingId === property._id} onClick={() => handleRepost(property._id)}>
                        <BusyLabel busy={repostingId === property._id} label="Reposting…"><i className="bi bi-arrow-repeat me-1" /> Repost property</BusyLabel>
                      </button>
                    )}
                    {property.isAvailable && (
                      <button type="button" className="btn btn-outline-secondary btn-sm" disabled={bookingOfflineId === property._id} onClick={() => handleBookOffline(property._id)}>
                        <BusyLabel busy={bookingOfflineId === property._id} label="Updating…"><i className="bi bi-house-lock me-1" /> Mark booked offline</BusyLabel>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )) : (
              <div className="dashboard-empty">
                <i className="bi bi-house-add" />
                <h2>No listings yet</h2>
                <p>Post your first property to reach renters.</p>
                <Link className="signup-btn" to="/seller/new-property">Post a listing</Link>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
};

export const PostProperty = () => <OwnerProperties mode="post" />;
