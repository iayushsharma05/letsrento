import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { getProperties } from "../services/propertyApi";
import { getSavedLocation, LOCATION_STORAGE_KEY } from "../services/location";
import { BusyLabel } from "../components/LoadingStates";
import { MiniHomeRating } from "../components/HomeRating";
import LikeButton from "../components/LikeButton";

import { useAuth } from "../context/AuthContext";

const propertyTypes = ["Any", "Home", "PG", "Flat"];
const configurations = ["Any BHK", "1RK", "1BHK", "2BHK", "3BHK", "4BHK"];
const sharingTypes = [
  { value: "single", label: "Single sharing" },
  { value: "double", label: "Double sharing" },
  { value: "triple", label: "Triple sharing" },
  { value: "quadruple", label: "Four sharing" },
];
const nearbyRadiusKm = 25;
const imageSource = (property) => property.images?.[0] || null;

export const BrowseProperties = () => {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const urlMaxRent = searchParams.get("maxRent") || "";
  const urlCity = searchParams.get("city") || "";
  const urlPropertyType = searchParams.get("propertyType") || "";
  const urlSearch = searchParams.get("search") || "";
  const urlSharingType = searchParams.get("sharingType") || "";
  const hasUrlFilters = Boolean(urlMaxRent || urlCity || urlPropertyType || urlSearch || urlSharingType);
  const [listings, setListings] = useState([]);
  const hiddenOwner = ["tenant", "buyer"].includes(user?.activeRole || user?.role) ? user.id : null;
  const properties = hiddenOwner ? listings.filter((item) => (item.owner?._id || item.owner) !== hiddenOwner) : listings;
  const [status, setStatus] = useState("Finding nearby homes…");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAction, setLoadingAction] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [searchValue, setSearchValue] = useState(urlSearch || urlCity);
  const [propertyType, setPropertyType] = useState(urlPropertyType || "Any");
  const [configuration, setConfiguration] = useState("Any BHK");
  const [minRent, setMinRent] = useState("");
  const [maxRent, setMaxRent] = useState(urlMaxRent);
  const [sharingType, setSharingType] = useState(urlSharingType);
  const [availableBedsOnly, setAvailableBedsOnly] = useState(false);
  const [airConditioning, setAirConditioning] = useState(false);
  const [wifi, setWifi] = useState(false);
  const [foodAvailable, setFoodAvailable] = useState(false);
  const [nearby, setNearby] = useState(false);
  const [error, setError] = useState("");
  const filtersRef = useRef({});
  const pageRef = useRef(1);
  const sentinelRef = useRef(null);
  const locationRef = useRef(null);
  const requestRef = useRef(0);
  const city = user?.city?.trim();

  // An older location lookup or page request must never replace a newer search.
  const load = useCallback(async (page, filters = filtersRef.current, action = "") => {
    const request = ++requestRef.current;
    if (page === 1) {
      filtersRef.current = filters;
      setLoading(true);
      setLoadingMore(false);
      setHasMore(false);
      setLoadingAction(action);
      setNearby(filters.lat != null || Boolean(filters.city));
    } else {
      setLoadingMore(true);
    }
    setError("");
    try {
      const result = await getProperties({ ...filters, page, limit: 12 });
      if (request !== requestRef.current) return;
      setListings((items) => page === 1 ? result.properties : [...items, ...result.properties]);
      setHasMore(result.hasMore);
      pageRef.current = page;
    } catch {
      if (request !== requestRef.current) return;
      if (page === 1) setListings([]);
      setError("Could not load properties.");
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
        setLoadingMore(false);
        setLoadingAction("");
      }
    }
  }, []);

  const browseNearby = useCallback((filters = {}, refresh = false) => {
    const request = ++requestRef.current;
    const saved = locationRef.current || getSavedLocation();
    const showNearby = (location, label) => {
      locationRef.current = location;
      setStatus(`Within ${nearbyRadiusKm} km of ${label}`);
      load(1, { ...filters, ...location, radiusKm: nearbyRadiusKm }, "nearby");
    };
    const fallback = () => {
      if (request !== requestRef.current) return;
      if (refresh) toast.error("Could not get your current location. Check your location permissions.");
      if (saved) return showNearby(saved, "your saved location");
      setStatus(city ? `Homes in ${city}` : "All locations");
      load(1, city ? { ...filters, city } : filters);
    };

    if (saved && !refresh) return showNearby(saved, locationRef.current ? "your location" : "your saved location");
    if (!navigator.geolocation) return fallback();
    setLoading(true);
    setLoadingMore(false);
    setHasMore(false);
    setLoadingAction("locating");
    setStatus("Finding nearby homes…");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (request !== requestRef.current) return;
      const location = { lat: coords.latitude, lng: coords.longitude };
      if (refresh) {
        try {
          localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(location));
        } catch { /* In private browsing the in-memory location is enough. */ }
      }
      showNearby(location, "your current location");
    }, fallback, { timeout: 6000, maximumAge: 300000 });
  }, [city, load]);

  useEffect(() => {
    if (hasUrlFilters) {
      const initialFilters = {
        ...(urlCity && { city: urlCity }),
        ...(urlSearch && { search: urlSearch }),
        ...(urlPropertyType && urlPropertyType !== "Any" && { propertyType: urlPropertyType }),
        ...(urlMaxRent && { maxRent: urlMaxRent }),
        ...(urlSharingType && { sharingType: urlSharingType }),
      };
      if (urlCity || urlSearch) {
        const parts = [];
        if (urlPropertyType) parts.push(`${urlPropertyType} listings`);
        if (urlCity) parts.push(`in ${urlCity}`);
        if (urlMaxRent) parts.push(`up to ₹${Number(urlMaxRent).toLocaleString("en-IN")}/mo`);
        if (urlSearch) parts.push(`matching "${urlSearch}"`);
        setStatus(parts.length ? parts.join(" ") : "Filtered homes");
        load(1, initialFilters);
      } else {
        // Keep budget/type quick filters scoped to the user's nearby area (or profile city).
        browseNearby(initialFilters);
      }
    } else {
      browseNearby();
    }
    return () => { requestRef.current += 1; };
  }, [browseNearby, hiddenOwner, hasUrlFilters, urlCity, urlSearch, urlPropertyType, urlMaxRent, urlSharingType, load]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || loading || loadingMore || !hasMore || error) return;
    const request = requestRef.current;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && request === requestRef.current) load(pageRef.current + 1);
    }, { rootMargin: "240px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, error, load]);

  const applyFilters = (event, nearMe = false) => {
    event.preventDefault();
    if (minRent !== "" && maxRent !== "" && Number(minRent) > Number(maxRent)) {
      toast.error("Maximum budget must be greater than or equal to minimum budget.");
      return;
    }
    const filters = {
      ...(propertyType !== "Any" && { propertyType }),
      ...(configuration !== "Any BHK" && { configuration }),
      ...(minRent !== "" && { minRent }),
      ...(maxRent !== "" && { maxRent }),
      ...(propertyType === "PG" && sharingType && { sharingType }),
      ...(propertyType === "PG" && availableBedsOnly && { availableBedsOnly: "true" }),
      ...(propertyType === "PG" && airConditioning && { airConditioning: "true" }),
      ...(propertyType === "PG" && wifi && { wifi: "true" }),
      ...(propertyType === "PG" && foodAvailable && { foodAvailable: "true" }),
    };
    if (nearMe) {
      setSearchValue("");
      browseNearby(filters, true);
      return;
    }
    const search = searchValue.trim();
    const isPropertyId = /^LR-[A-Z0-9]+$/i.test(search);
    if (isPropertyId) {
      filters.propertyId = search.toUpperCase();
      setStatus(`Property ID: ${filters.propertyId}`);
      load(1, filters, "search");
      return;
    }
    if (search) {
      filters.search = search;
      setStatus(`Homes matching “${search}”`);
      load(1, filters, "search");
      return;
    }
    // Keep budget/type filters scoped to nearby location (or profile city) instead of pulling faraway cities.
    if (locationRef.current || getSavedLocation() || city) {
      browseNearby(filters);
      return;
    }
    setStatus("All locations");
    load(1, filters, "search");
  };

  const resetFilters = () => {
    setSearchValue("");
    setPropertyType("Any");
    setConfiguration("Any BHK");
    setMinRent("");
    setMaxRent("");
    setSharingType("");
    setAvailableBedsOnly(false);
    setAirConditioning(false);
    setWifi(false);
    setFoodAvailable(false);
    browseNearby();
  };

  const cards = (count) => Array.from({ length: count }, (_, index) => (
    <div className="property-card property-skeleton" key={`skeleton-${index}`}>
      <div className="skeleton property-skeleton__image" />
      <div><div className="skeleton skeleton-line short" /><div className="skeleton skeleton-line" /><div className="skeleton skeleton-line medium" /></div>
    </div>
  ));

  return (
    <main className="dashboard-page browse-properties-page">
      <div className="container py-4 py-lg-5">
        <p className="eyebrow">Property search</p>
        <h1>Find a place to <span>call home</span></h1>
        <form id="property-search" className="property-search-panel" onSubmit={applyFilters}>
          <label className="property-search-input">
            <span className="visually-hidden">Search location or property ID</span>
            <i className="bi bi-search" />
            <input type="search" value={searchValue} onChange={(event) => setSearchValue(event.target.value)} placeholder="City, area or ID" />
          </label>
          <button className="btn btn-outline-secondary near-me-btn" type="button" onClick={(event) => {
            if (event.currentTarget.form.reportValidity()) applyFilters(event, true);
          }} disabled={loadingAction === "locating" || loadingAction === "nearby"}>
            <BusyLabel busy={loadingAction === "locating"} label="Locating…"><i className="bi bi-crosshair me-1" /> Near me</BusyLabel>
          </button>
          <div className="property-filter-row">
            <fieldset className="type-filter-group">
              <legend>Property type</legend>
              <div className="type-filter-options">
                {propertyTypes.map((type) => (
                  <button className={propertyType === type ? "active" : ""} type="button" key={type} onClick={() => setPropertyType(type)} aria-pressed={propertyType === type}>{type}</button>
                ))}
              </div>
            </fieldset>
            <label className="filter-select">
              <span>Bedrooms</span>
              <select value={configuration} onChange={(event) => setConfiguration(event.target.value)}>
                {configurations.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="filter-budget">
              <span>Min budget</span>
              <input aria-label="Minimum monthly rent" type="number" min="0" value={minRent} onChange={(event) => setMinRent(event.target.value)} placeholder="₹ Any" />
            </label>
            {propertyType === "PG" && <>
              <label className="filter-select">
                <span>Sharing type</span>
                <select value={sharingType} onChange={(event) => setSharingType(event.target.value)}>
                  <option value="">Any sharing</option>
                  {sharingTypes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <div className="d-flex flex-wrap gap-2 align-items-center">
                <label className="form-check-label"><input className="form-check-input me-1" type="checkbox" checked={availableBedsOnly} onChange={(event) => setAvailableBedsOnly(event.target.checked)} />Available beds only</label>
                <label className="form-check-label"><input className="form-check-input me-1" type="checkbox" checked={airConditioning} onChange={(event) => setAirConditioning(event.target.checked)} />AC</label>
                <label className="form-check-label"><input className="form-check-input me-1" type="checkbox" checked={wifi} onChange={(event) => setWifi(event.target.checked)} />Wi-Fi</label>
                <label className="form-check-label"><input className="form-check-input me-1" type="checkbox" checked={foodAvailable} onChange={(event) => setFoodAvailable(event.target.checked)} />Food</label>
              </div>
            </>}
            <label className="filter-budget">
              <span>Max budget</span>
              <input aria-label="Maximum monthly rent" type="number" min="0" value={maxRent} onChange={(event) => setMaxRent(event.target.value)} placeholder="₹ Any" />
            </label>
            <button type="submit" className="btn btn-primary property-search-submit" disabled={loadingAction === "search"}>
              <BusyLabel busy={loadingAction === "search"} label="Searching…"><i className="bi bi-search me-1" /> Search</BusyLabel>
            </button>
            <button type="button" className="btn btn-link reset-filters-btn" onClick={resetFilters}>Clear</button>
          </div>
        </form>

        <div className="property-results-heading" aria-live="polite">
          <h2>{status}</h2>
          {!loading && !error && <span>{properties.length}{hasMore ? "+" : ""} {properties.length === 1 && !hasMore ? "property" : "properties"}</span>}
        </div>

        {error && !loading && <div className="alert alert-warning mt-3" role="alert">
          {error} <button className="btn btn-link" onClick={() => load(properties.length ? pageRef.current + 1 : 1)}>Retry</button>
        </div>}
        {loading ? <div className="property-grid" aria-label="Loading properties">{cards(5)}</div> : (
          <>
            <div className="property-grid">
              {properties.map((property) => (
                <article className="property-card" key={property._id}>
                  <Link className="property-card-image-link" to={`/properties/${property._id}`} aria-label={`View ${property.title}`}>
                    <div className="property-image">
                      {imageSource(property) ? <img src={imageSource(property)} alt={property.title} loading="lazy" decoding="async" /> : <i className="bi bi-house-door" />}
                      {!property.isAvailable && <span className="sold-badge">Unavailable</span>}
                      <span className="property-image-type">{property.propertyType || "Rental"}</span>
                      <LikeButton
                        propertyId={property._id}
                        ownerId={property.owner?._id || property.owner}
                        className="lr-like-btn--overlay"
                      />
                    </div>
                  </Link>
                  <div className="property-card-copy">
                    <div className="property-card-title-row">
                      <span className="property-city">{property.locality || property.city}</span>
                      <MiniHomeRating average={property.ratingAverage} count={property.ratingCount} />
                      {property.propertyId && <span className="property-id-tag">ID: {property.propertyId}</span>}
                    </div>
                    <h3 title={property.title}>{property.title}</h3>
                    <p className="property-location-line">
                      <i className="bi bi-geo-alt" />
                      <span className="property-location-name">{[property.locality, property.city].filter(Boolean).join(", ")}</span>
                      {Number.isFinite(property.distanceKm) && <span className="property-distance">
                        {property.distanceKm < 0.1 ? "Under 100 m" : property.distanceKm.toFixed(1) + " km"} away
                      </span>}
                    </p>
                    <div className="property-summary-facts">
                      {property.roomTypes?.length > 0 && <>
                        <span>{property.pgAvailability?.availableRooms ?? 0} rooms available</span>
                        {property.pgAvailability?.unassignedRooms > 0 && <span>{property.pgAvailability.unassignedRooms} unassigned</span>}
                        {property.roomTypes.filter((type) => type.availableBeds > 0).map((type) => <span key={type.sharingType}>
                          {sharingTypes.find((option) => option.value === type.sharingType)?.label}
                        </span>)}
                      </>}
                      {property.configuration && <span>{property.configuration}</span>}
                      <span>{property.bedrooms} Bed</span>
                      <span>{property.bathrooms} Bath</span>
                      {property.furnishing && <span>{property.furnishing}</span>}
                    </div>
                  </div>
                  <div className="property-card-footer">
                    <strong>₹{Number(property.rent).toLocaleString("en-IN")} <small>/ month</small></strong>
                    <Link className="property-chat-btn" to={`/properties/${property._id}`}>View details <i className="bi bi-arrow-right" /></Link>
                  </div>
                </article>
              ))}
              {loadingMore && cards(3)}
            </div>
            {!error && properties.length === 0 && (
              <div className="dashboard-empty">
                <i className="bi bi-house" />
                <h2>{nearby ? "No nearby listings found" : "No listings found"}</h2>
                <p>{nearby ? "Try another city or search all locations with these filters." : "Try a different area, property ID or budget."}</p>
                {nearby ? <button className="btn btn-primary" type="submit" form="property-search">Search all locations</button>
                  : <button className="btn btn-outline-primary" type="button" onClick={resetFilters}>Clear filters</button>}
              </div>
            )}
            {hasMore && !error && <div className="scroll-sentinel" ref={sentinelRef}>Loading more homes…</div>}
            {!hasMore && properties.length > 0 && (nearby
              ? <p className="feed-end">Want to see more? <button type="submit" form="property-search" className="btn btn-link btn-sm">Search all locations</button></p>
              : <p className="feed-end">You’ve seen all matching listings.</p>)}
          </>
        )}
      </div>
    </main>
  );
};

export { OwnerProperties, PostProperty } from "./OwnerProperties";
