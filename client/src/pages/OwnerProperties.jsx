import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { bookPropertyOffline, createProperty, getMyProperties, repostProperty } from "../services/propertyApi";
import { reverseGeocode, searchLocations } from "../services/location";
import { useAuth } from "../context/AuthContext";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

const PropertyMap = lazy(() => import("../components/PropertyMap"));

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

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

const compressImage = async (file) => {
  const bitmap = await createImageBitmap(file);
  try {
    for (let maxDimension = 2560; maxDimension >= 640; maxDimension = Math.floor(maxDimension * 0.8)) {
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image compression is not supported by this browser.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (let quality = 0.85; quality >= 0.45; quality -= 0.1) {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size < MAX_IMAGE_SIZE_BYTES) {
          const name = file.name.replace(/\.[^.]+$/, "") || "property-image";
          return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
        }
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error(`${file.name} could not be compressed below 5 MB. Please choose a smaller image.`);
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
  const [previewImage, setPreviewImage] = useState("");
  const [form, setForm] = useState(emptyForm);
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
    if (!files[0]) {
      setPreviewImage("");
      return undefined;
    }
    const imageUrl = URL.createObjectURL(files[0]);
    setPreviewImage(imageUrl);
    return () => URL.revokeObjectURL(imageUrl);
  }, [files]);

  const hasLocation = location.latitude !== "" && location.longitude !== "";
  const mapLink = hasLocation
    ? `https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`
    : "";

  const update = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  const handleImageSelection = async (event) => {
    const selectedFiles = [...event.target.files].slice(0, 5);
    event.target.value = "";
    const oversizedFiles = selectedFiles.filter((file) => file.size >= MAX_IMAGE_SIZE_BYTES);
    if (!oversizedFiles.length) {
      setFiles(selectedFiles);
      return;
    }

    const toastId = toast.loading("An image is over 5 MB. Compressing selected images...");
    setCompressingImages(true);
    try {
      const compressedFiles = await Promise.all(selectedFiles.map((file) => (
        file.size >= MAX_IMAGE_SIZE_BYTES ? compressImage(file) : file
      )));
      setFiles(compressedFiles);
      toast.success(`${oversizedFiles.length} image(s) compressed to under 5 MB.`, { id: toastId });
    } catch (error) {
      toast.error(error.message || "Could not compress the selected image.", { id: toastId });
    } finally {
      setCompressingImages(false);
    }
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
    if (!isOwnerMode) return toast.error("Switch to owner mode from your profile before posting.");
    if (!files.length) return toast.error("Add at least one property image.");
    if (!hasLocation) return toast.error("Choose the property location using search, detect location, or the map.");

    try {
      setPublishing(true);
      setCreatedPropertyId("");
      const payload = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        if (value || !["availableFrom", "securityDeposit"].includes(key)) payload.append(key, value);
      });
      payload.append("bedrooms", form.configuration === "1RK" ? "1" : form.configuration.slice(0, 1));
      payload.append("latitude", location.latitude);
      payload.append("longitude", location.longitude);
      if (location.locality) payload.append("locality", location.locality);
      if (location.pinCode) payload.append("pinCode", location.pinCode);
      selectedAmenities.forEach((amenity) => payload.append("amenities", amenity));
      files.forEach((file) => payload.append("images", file));
      const { property } = await createProperty(payload);
      setCreatedPropertyId(property?.propertyId || "");
      toast.success(property?.propertyId ? `Property listed. ID: ${property.propertyId}` : "Property listed successfully.");
      setFiles([]);
      setForm(emptyForm);
      setLocation({ latitude: "", longitude: "", locality: "", pinCode: "", label: "" });
      setLocationQuery("");
      setSelectedAmenities([]);
      setLocationStatus("Search for the property address or detect its location.");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not list property");
    } finally {
      setPublishing(false);
    }
  };

  const postForm = (
    <form className="property-form post-property-form" onSubmit={submit}>
      <fieldset disabled={publishing || compressingImages}>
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
        <label>
          Room configuration
          <select required name="configuration" value={form.configuration} onChange={update}>
            {["1RK", "1BHK", "2BHK", "3BHK", "4BHK"].map((configuration) => <option key={configuration} value={configuration}>{configuration}</option>)}
          </select>
        </label>
        <label>
          City
          <input required name="city" value={form.city} onChange={update} placeholder="Mumbai" />
        </label>
        <label>
          Property address
          <input required name="address" value={form.address} onChange={update} placeholder="Street, area, city" />
        </label>
        <div className="form-row">
          <label>Monthly rent<input required min="0" type="number" name="rent" value={form.rent} onChange={update} /></label>
          <label>Bathrooms<input required min="0" type="number" name="bathrooms" value={form.bathrooms} onChange={update} /></label>
        </div>
        <div className="form-row">
          <label>Security deposit<input min="0" type="number" name="securityDeposit" value={form.securityDeposit} onChange={update} /></label>
          <label>Move-in date<input type="date" name="availableFrom" value={form.availableFrom} onChange={update} /></label>
        </div>
        <label>
          Property images
          <input required type="file" accept="image/*" multiple onChange={handleImageSelection} />
          <small>{files.length ? `${files.length} image(s) selected` : "Upload up to 5 images. Each must be under 5 MB; larger images are automatically compressed."}</small>
        </label>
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
      <button className="signup-btn" disabled={publishing || compressingImages || !isOwnerMode}>
        <BusyLabel busy={publishing} label="Publishing property…">Publish property <i className="bi bi-arrow-right" /></BusyLabel>
      </button>
    </form>
  );

  const listingPreview = (
    <aside className="listing-live-preview">
      <p className="eyebrow">Preview</p>
      <h2>Your listing details</h2>
      <div className="listing-preview-image">
        {previewImage ? <img src={previewImage} alt="Selected property preview" /> : <i className="bi bi-house-door" />}
      </div>
      <span className="property-city">{form.city || "Your city"}</span>
      <h3>{form.title || "Property title"}</h3>
      <p className="listing-preview-config">{form.propertyType} · {form.configuration}</p>
      {createdPropertyId && <p className="listing-preview-id"><i className="bi bi-check-circle me-1" /> Your Property ID: <strong>{createdPropertyId}</strong></p>}
      <p className="listing-preview-address"><i className="bi bi-geo-alt me-1" />{form.address || "Property address"}</p>
      <div className="property-facts">
        <span>{form.configuration}</span>
        <span>{form.bathrooms || "–"} Bathrooms</span>
        <span>{Number(form.securityDeposit) ? `₹${Number(form.securityDeposit).toLocaleString("en-IN")} deposit` : "No deposit"}</span>
        <span>{form.availableFrom ? `From ${new Date(`${form.availableFrom}T00:00:00`).toLocaleDateString("en-IN")}` : "Move-in immediately"}</span>
        <strong>{form.rent ? `₹${Number(form.rent).toLocaleString("en-IN")} / month` : "Monthly rent"}</strong>
      </div>
      <p className="listing-preview-description">{form.description || "Your property description will appear here."}</p>
      {selectedAmenities.length > 0 && <div className="property-highlight-pills">{selectedAmenities.map((amenity) => <span key={amenity}>{amenity}</span>)}</div>}
      <small className="text-secondary">This preview is only visible to you while creating the listing.</small>
    </aside>
  );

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
