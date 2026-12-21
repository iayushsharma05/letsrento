import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { getProperties } from "../services/propertyApi";
import { getSavedLocation, LOCATION_STORAGE_KEY } from "../services/location";
import { BusyLabel } from "../components/LoadingStates";

const propertyTypes = ["Any", "Home", "PG", "Flat"];
const configurations = ["Any BHK", "1RK", "1BHK", "2BHK", "3BHK", "4BHK"];
const nearbyRadiusKm = 25;
const imageSource = (property) => property.images?.[0] || null;

export const BrowseProperties = () => {
  const [properties, setProperties] = useState([]);
  const [status, setStatus] = useState("Find a place to call home");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [locating, setLocating] = useState(false);
  const [loadingAction, setLoadingAction] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [propertyType, setPropertyType] = useState("Any");
  const [configuration, setConfiguration] = useState("Any BHK");
  const [minRent, setMinRent] = useState("");
  const [maxRent, setMaxRent] = useState("");
  const filtersRef = useRef({});
  const pageRef = useRef(1);
  const sentinelRef = useRef(null);

  const load = useCallback(async (page, filters = filtersRef.current, action = "") => {
    try {
      if (page === 1) {
        setLoading(true);
        setLoadingAction(action);
      }
      else setLoadingMore(true);
      const result = await getProperties({ ...filters, page, limit: 12 });
      setProperties((items) => page === 1 ? result.properties : [...items, ...result.properties]);
      setHasMore(result.hasMore);
      pageRef.current = page;
    } catch {
      toast.error("Could not load properties");
    } finally {
      setLoading(false);
      setLoadingMore(false);
      setLoadingAction("");
    }
  }, []);

  useEffect(() => {
    const savedLocation = getSavedLocation();
    const filters = savedLocation ? { lat: savedLocation.lat, lng: savedLocation.lng, radiusKm: nearbyRadiusKm } : {};
    filtersRef.current = filters;
    setStatus(savedLocation ? `Homes within ${nearbyRadiusKm} km of your saved location` : "Find a place to call home");
    load(1, filters);
  }, [load]);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && hasMore && !loading && !loadingMore) load(pageRef.current + 1);
    }, { rootMargin: "240px" });
    const node = sentinelRef.current;
    if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, load]);

  const applyFilters = (event) => {
    event.preventDefault();
    if (minRent !== "" && maxRent !== "" && Number(minRent) > Number(maxRent)) {
      toast.error("Maximum budget must be greater than or equal to minimum budget.");
      return;
    }
    const search = searchValue.trim();
    const isPropertyId = /^LR-[A-Z0-9]+$/i.test(search);
    const filters = {
      ...(isPropertyId ? { propertyId: search.toUpperCase() } : search ? { search } : {}),
      ...(propertyType !== "Any" ? { propertyType } : {}),
      ...(configuration !== "Any BHK" ? { configuration } : {}),
      ...(minRent !== "" ? { minRent } : {}),
      ...(maxRent !== "" ? { maxRent } : {}),
    };
    filtersRef.current = filters;
    setStatus(isPropertyId ? `Property ID: ${search.toUpperCase()}` : search ? `Homes matching “${search}”` : "Available rental homes");
    load(1, filters, "search");
  };

  const useCurrentLocation = () => {
    if (minRent !== "" && maxRent !== "" && Number(minRent) > Number(maxRent)) {
      toast.error("Maximum budget must be greater than or equal to minimum budget.");
      return;
    }
    if (!navigator.geolocation) {
      toast.error("Location access is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const filters = {
          lat: coords.latitude,
          lng: coords.longitude,
          radiusKm: nearbyRadiusKm,
          ...(propertyType !== "Any" ? { propertyType } : {}),
          ...(configuration !== "Any BHK" ? { configuration } : {}),
          ...(minRent !== "" ? { minRent } : {}),
          ...(maxRent !== "" ? { maxRent } : {}),
        };
        localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify({ lat: coords.latitude, lng: coords.longitude }));
        setSearchValue("");
        filtersRef.current = filters;
        setStatus(`Homes within ${nearbyRadiusKm} km of your current location`);
        load(1, filters, "nearby").finally(() => setLocating(false));
      },
      () => {
        setLocating(false);
        toast.error("Could not get your location. Check your browser location permissions.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  };

  const resetFilters = () => {
    localStorage.removeItem(LOCATION_STORAGE_KEY);
    setSearchValue("");
    setPropertyType("Any");
    setConfiguration("Any BHK");
    setMinRent("");
    setMaxRent("");
    filtersRef.current = {};
    setStatus("Available rental homes");
    load(1, {}, "reset");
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
        <p className="eyebrow">{status}</p>
        <h1>Find a place to call home</h1>
        <form className="property-search-panel" onSubmit={applyFilters}>
          <label className="property-search-input">
            <span className="visually-hidden">Search location or property ID</span>
            <i className="bi bi-search" />
            <input value={searchValue} onChange={(event) => setSearchValue(event.target.value)} placeholder="Search location, locality or Property ID (LR-…)" />
          </label>
          <button className="btn btn-outline-secondary near-me-btn" type="button" onClick={useCurrentLocation} disabled={locating || loading}><BusyLabel busy={locating} label="Finding you…"><i className="bi bi-crosshair me-1" /> Near me</BusyLabel></button>
          <button className="btn btn-primary property-search-submit" type="submit" disabled={loading}><BusyLabel busy={loadingAction === "search"} label="Searching…"><i className="bi bi-search me-1" /> Search homes</BusyLabel></button>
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
            <label className="filter-budget">
              <span>Max budget</span>
              <input aria-label="Maximum monthly rent" type="number" min="0" value={maxRent} onChange={(event) => setMaxRent(event.target.value)} placeholder="₹ Any" />
            </label>
            <button type="submit" className="btn btn-outline-primary apply-filters-btn" disabled={loading}><BusyLabel busy={loadingAction === "search"} label="Applying…">Apply filters</BusyLabel></button>
            <button type="button" className="btn btn-link reset-filters-btn" onClick={resetFilters} disabled={loading}><BusyLabel busy={loadingAction === "reset"} label="Clearing…">Clear</BusyLabel></button>
          </div>
        </form>

        <div className="property-results-heading">
          <h2>{status}</h2>
          {!loading && <span>{properties.length}{hasMore ? "+" : ""} properties</span>}
        </div>

        {loading ? <div className="property-grid" aria-label="Loading properties">{cards(5)}</div> : (
          <>
            <div className="property-grid">
              {properties.map((property) => (
                <article className="property-card" key={property._id}>
                  <Link className="property-card-image-link" to={`/properties/${property._id}`} aria-label={`View ${property.title}`}>
                    <div className="property-image">
                      {imageSource(property) ? <img src={imageSource(property)} alt={property.title} /> : <i className="bi bi-house-door" />}
                      {!property.isAvailable && <span className="sold-badge">Unavailable</span>}
                      <span className="property-image-type">{property.propertyType || "Rental"}</span>
                    </div>
                  </Link>
                  <div className="property-card-copy">
                    <div className="property-card-title-row">
                      <div>
                        <span className="property-city">{property.locality || property.city}</span>
                        <h3>{property.title}</h3>
                      </div>
                      {property.propertyId && <span className="property-id-tag">ID: {property.propertyId}</span>}
                    </div>
                    <p className="property-location-line"><i className="bi bi-geo-alt" /> {[property.locality, property.city].filter(Boolean).join(", ")}</p>
                    <div className="property-summary-facts">
                      {property.configuration && <span>{property.configuration}</span>}
                      <span>{property.bedrooms} Bed</span>
                      <span>{property.bathrooms} Bath</span>
                      {property.furnishing && <span>{property.furnishing}</span>}
                    </div>
                    <div className="property-card-footer">
                      <strong>₹{Number(property.rent).toLocaleString("en-IN")} <small>/ month</small></strong>
                      <Link className="property-chat-btn" to={`/properties/${property._id}`}>View details <i className="bi bi-arrow-right" /></Link>
                    </div>
                  </div>
                </article>
              ))}
              {loadingMore && cards(3)}
            </div>
            {properties.length === 0 && <div className="dashboard-empty"><i className="bi bi-house" /><h2>No listings found</h2><p>Try a different area, Property ID, or budget.</p><button className="btn btn-outline-primary" type="button" onClick={resetFilters} disabled={loading}><BusyLabel busy={loadingAction === "reset"} label="Clearing…">Clear filters</BusyLabel></button></div>}
            {hasMore && <div className="scroll-sentinel" ref={sentinelRef}>Loading more homes…</div>}
            {!hasMore && properties.length > 0 && <p className="feed-end">You’ve seen all available listings.</p>}
          </>
        )}
      </div>
    </main>
  );
};

export { OwnerProperties, PostProperty } from "./OwnerProperties";
