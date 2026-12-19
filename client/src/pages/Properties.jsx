import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { getProperties } from "../services/propertyApi";
import { getSavedLocation, LOCATION_STORAGE_KEY } from "../services/location";

const imageSource = (property) => property.images?.[0] || null;

export const BrowseProperties = () => {
  const [properties, setProperties] = useState([]);
  const [status, setStatus] = useState("Finding homes near you…");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const locationRef = useRef({});
  const searchRef = useRef("");
  const pageRef = useRef(1);
  const sentinelRef = useRef(null);

  const load = useCallback(async (page, location = locationRef.current, search = searchRef.current) => {
    try {
      if (page === 1) setLoading(true);
      else setLoadingMore(true);
      const result = await getProperties({ ...location, search: search || undefined, page, limit: 12 });
      setProperties((items) => page === 1 ? result.properties : [...items, ...result.properties]);
      setHasMore(result.hasMore);
      pageRef.current = page;
    } catch {
      toast.error("Could not load properties");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const useCurrentLocation = useCallback((refresh = false) => {
    const start = (location) => {
      locationRef.current = location;
      searchRef.current = "";
      setSearchValue("");
      setStatus(location.lat ? "Homes near your current location" : "All available rental homes");
      load(1, location, "");
    };
    const savedLocation = refresh ? null : getSavedLocation();
    if (savedLocation) return start(savedLocation);
    if (!navigator.geolocation) return start({});
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const location = { lat: coords.latitude, lng: coords.longitude };
        localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(location));
        start(location);
      },
      () => start({}),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }, [load]);

  useEffect(() => { useCurrentLocation(); }, [useCurrentLocation]);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && hasMore && !loading && !loadingMore) load(pageRef.current + 1);
    }, { rootMargin: "240px" });
    const node = sentinelRef.current;
    if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, load]);

  const submitSearch = (event) => {
    event.preventDefault();
    const search = searchValue.trim();
    searchRef.current = search;
    locationRef.current = {};
    setStatus(search ? `Rental homes matching “${search}”` : "All available rental homes");
    load(1, {}, search);
  };

  const cards = (count) => Array.from({ length: count }, (_, index) => (
    <div className="property-card property-skeleton" key={`skeleton-${index}`}>
      <div className="skeleton property-skeleton__image" />
      <div><div className="skeleton skeleton-line short" /><div className="skeleton skeleton-line" /><div className="skeleton skeleton-line medium" /></div>
    </div>
  ));

  return (
    <main className="dashboard-page">
      <div className="container py-5">
        <p className="eyebrow">{status}</p>
        <h1>Find a place to call home</h1>
        <form className="d-flex flex-column flex-sm-row gap-2 my-4" onSubmit={submitSearch}>
          <label className="visually-hidden" htmlFor="property-search">Search city, locality, area, landmark or PIN code</label>
          <input id="property-search" className="form-control" value={searchValue} onChange={(event) => setSearchValue(event.target.value)} placeholder="Search city, locality, area, landmark or PIN code" />
          <button className="btn btn-primary" type="submit"><i className="bi bi-search me-1" /> Search</button>
          <button className="btn btn-outline-secondary" type="button" onClick={() => useCurrentLocation(true)}><i className="bi bi-crosshair me-1" /> Near me</button>
        </form>
        {loading ? <div className="property-grid" aria-label="Loading properties">{cards(6)}</div> : (
          <>
            <div className="property-grid">
              {properties.map((property) => (
                <article className="property-card" key={property._id}>
                  <div className="property-image">
                    {imageSource(property) ? <img src={imageSource(property)} alt={property.title} /> : <i className="bi bi-house-door" />}
                    {!property.isAvailable && <span className="sold-badge">Unavailable</span>}
                  </div>
                  <div>
                    <span className="property-city">{property.city}</span>
                    <h2>{property.title}</h2>
                    <p>{property.bedrooms} bed · {property.bathrooms} bath</p>
                    <strong>₹{Number(property.rent).toLocaleString("en-IN")} <small>/ month</small></strong>
                    <Link className="property-chat-btn" to={`/properties/${property._id}`}>View property details <i className="bi bi-arrow-right" /></Link>
                  </div>
                </article>
              ))}
              {loadingMore && cards(3)}
            </div>
            {properties.length === 0 && <div className="dashboard-empty"><i className="bi bi-house" /><h2>No listings found</h2><p>Try a different city or search area.</p></div>}
            {hasMore && <div className="scroll-sentinel" ref={sentinelRef}>Loading more homes…</div>}
            {!hasMore && properties.length > 0 && <p className="feed-end">You’ve seen all available listings.</p>}
          </>
        )}
      </div>
    </main>
  );
};

export { OwnerProperties, PostProperty } from "./OwnerProperties";
