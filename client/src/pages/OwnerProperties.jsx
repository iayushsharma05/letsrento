import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { createProperty, getMyProperties } from "../services/propertyApi";

const PropertyMap = lazy(() => import("../components/PropertyMap"));

const emptyForm = {
  title: "",
  propertyType: "Flat",
  configuration: "1BHK",
  city: "",
  address: "",
  rent: "",
  bathrooms: "",
  description: "",
};

const toMapQuery = (form, location) => {
  const hasCoordinates = location.latitude !== "" || location.longitude !== "";
  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  if (hasCoordinates) {
    if (
      location.latitude !== ""
      && location.longitude !== ""
      && Number.isFinite(latitude)
      && Number.isFinite(longitude)
      && latitude >= -90
      && latitude <= 90
      && longitude >= -180
      && longitude <= 180
    ) {
      return `${latitude},${longitude}`;
    }
    return "";
  }
  return [form.address, form.city].filter(Boolean).join(", ");
};

export const OwnerProperties = ({ mode = "listings" }) => {
  const [properties, setProperties] = useState([]);
  const [files, setFiles] = useState([]);
  const [location, setLocation] = useState({ latitude: "", longitude: "" });
  const [locationStatus, setLocationStatus] = useState("Add map coordinates or use the property address to preview its location.");
  const [loadingListings, setLoadingListings] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [previewImage, setPreviewImage] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [createdPropertyId, setCreatedPropertyId] = useState("");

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

  const mapQuery = useMemo(() => toMapQuery(form, location), [form, location]);
  const mapLink = mapQuery
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`
    : "";

  const update = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  const updateCoordinate = (event) => {
    setLocation((current) => ({ ...current, [event.target.name]: event.target.value }));
    setLocationStatus("Map preview updates when both coordinates are valid.");
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("Location access is not available in this browser. Enter coordinates or use the address preview.");
      return;
    }
    setLocationStatus("Getting your location…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocation({ latitude: String(coords.latitude), longitude: String(coords.longitude) });
        setLocationStatus("Coordinates added. Check the map pin before publishing.");
      },
      () => setLocationStatus("Could not get your location. Enter coordinates or use the address preview."),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!files.length) return toast.error("Add at least one property image.");

    const hasLatitude = location.latitude.trim() !== "";
    const hasLongitude = location.longitude.trim() !== "";
    if (hasLatitude !== hasLongitude) {
      return toast.error("Enter both latitude and longitude, or leave both blank.");
    }
    if (hasLatitude) {
      const latitude = Number(location.latitude);
      const longitude = Number(location.longitude);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return toast.error("Enter valid map coordinates.");
      }
    }

    try {
      setPublishing(true);
      setCreatedPropertyId("");
      const payload = new FormData();
      Object.entries(form).forEach(([key, value]) => payload.append(key, value));
      payload.append("bedrooms", form.configuration === "1RK" ? "1" : form.configuration.slice(0, 1));
      if (hasLatitude && hasLongitude) {
        payload.append("latitude", location.latitude);
        payload.append("longitude", location.longitude);
      }
      files.forEach((file) => payload.append("images", file));
      const { property } = await createProperty(payload);
      setCreatedPropertyId(property?.propertyId || "");
      toast.success(property?.propertyId ? `Property listed. ID: ${property.propertyId}` : "Property listed successfully.");
      setFiles([]);
      setForm(emptyForm);
      setLocation({ latitude: "", longitude: "" });
      setLocationStatus("Add map coordinates or use the property address to preview its location.");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not list property");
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
        <label>
          Property images
          <input required type="file" accept="image/*" multiple onChange={(event) => setFiles([...event.target.files].slice(0, 5))} />
          <small>{files.length ? `${files.length} image(s) selected` : "Upload up to 5 images (max 5 MB each)"}</small>
        </label>
        <section className="map-location-editor" aria-labelledby="map-location-title">
          <div className="d-flex justify-content-between align-items-start gap-2">
            <div>
              <h2 id="map-location-title">Property map location</h2>
              <p>Click the map to place the exact property pin. You can also use your current location or adjust the coordinates below.</p>
            </div>
            <button type="button" className="btn btn-sm btn-outline-primary flex-shrink-0" onClick={useCurrentLocation}>
              <i className="bi bi-crosshair me-1" /> Use my location
            </button>
          </div>
          <div className="coordinate-fields">
            <label>Latitude<input type="number" step="any" min="-90" max="90" name="latitude" value={location.latitude} onChange={updateCoordinate} placeholder="e.g. 19.0760" /></label>
            <label>Longitude<input type="number" step="any" min="-180" max="180" name="longitude" value={location.longitude} onChange={updateCoordinate} placeholder="e.g. 72.8777" /></label>
          </div>
          <p className="location-status"><i className="bi bi-geo-alt me-1" />{locationStatus}</p>
          <Suspense fallback={<div className="property-map-frame map-empty">Loading map…</div>}>
            <PropertyMap
              latitude={location.latitude}
              longitude={location.longitude}
              onSelect={({ latitude, longitude }) => {
                setLocation({ latitude: String(latitude.toFixed(6)), longitude: String(longitude.toFixed(6)) });
                setLocationStatus("Exact map pin selected.");
              }}
            />
          </Suspense>
          {mapLink && <a className="map-open-link" href={mapLink} target="_blank" rel="noreferrer">Check this location in Google Maps <i className="bi bi-box-arrow-up-right ms-1" /></a>}
        </section>
        <label>
          Description
          <textarea required name="description" value={form.description} onChange={update} placeholder="Describe the property, amenities and nearby landmarks." />
        </label>
      </fieldset>
      <button className="signup-btn" disabled={publishing}>
        {publishing ? <><span className="spinner-border spinner-border-sm" /> Publishing…</> : <>Publish property <i className="bi bi-arrow-right" /></>}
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
        <strong>{form.rent ? `₹${Number(form.rent).toLocaleString("en-IN")} / month` : "Monthly rent"}</strong>
      </div>
      <p className="listing-preview-description">{form.description || "Your property description will appear here."}</p>
      <small className="text-secondary">This preview is only visible to you while creating the listing.</small>
    </aside>
  );

  return (
    <main className="dashboard-page">
      <div className="container py-5">
        <p className="eyebrow">Owner workspace</p>
        <h1>{mode === "post" ? "Post a new listing" : "My listings"}</h1>
        {mode === "post" ? (
          <div className="post-property-layout">
            {postForm}
            {listingPreview}
          </div>
        ) : (
          <section className="my-listings-page">
            <h2 className="my-properties-title">Your listings ({loadingListings ? "…" : properties.length})</h2>
            {loadingListings ? (
              <><div className="skeleton skeleton-line" /><div className="skeleton skeleton-line" /></>
            ) : properties.length ? properties.map((property) => (
              <article className="my-property" key={property._id}>
                <i className="bi bi-house-check" />
                <div>
                  <strong>{property.title}</strong>
                  <span>{property.city} · ₹{Number(property.rent).toLocaleString("en-IN")}/month · ID: {property.propertyId || property._id}</span>
                  <Link to="/messages/chat" state={{ propertyId: property._id }}>Open messages</Link>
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
