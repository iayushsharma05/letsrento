import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getSavedProperties } from "../services/propertyApi";
import { SkeletonRows } from "../components/LoadingStates";
import { MiniHomeRating } from "../components/HomeRating";
import LikeButton from "../components/LikeButton";

export default function SavedProperties() {
  const [properties, setProperties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await getSavedProperties();
      setProperties(data.properties || []);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load your liked properties.");
      setProperties([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggle = (propertyId, liked) => {
    if (!liked) {
      setProperties((current) => current.filter((item) => String(item._id) !== String(propertyId)));
    }
  };

  return (
    <main className="dashboard-page">
      <div className="container py-4 py-lg-5" style={{ maxWidth: 1120 }}>
        <header className="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-4">
          <div>
            <p className="eyebrow">Your favourites</p>
            <h1 className="mb-1">Liked properties</h1>
            <p className="location-lead mb-0">Homes and PGs you saved to compare and revisit anytime.</p>
          </div>
          <Link className="btn btn-outline-primary btn-sm" to="/properties">
            <i className="bi bi-search me-1" /> Browse more
          </Link>
        </header>

        {error && <div className="alert alert-danger" role="alert">{error}</div>}

        {loading ? (
          <div className="lr-panel p-4"><SkeletonRows count={3} /></div>
        ) : error ? null : properties.length === 0 ? (
          <section className="lr-panel lr-empty">
            <i className="bi bi-heart" />
            <h2>No liked properties yet</h2>
            <p>Tap the heart icon on any PG or flat to save it here for quick access.</p>
            <Link to="/properties">Explore homes</Link>
          </section>
        ) : (
          <div className="property-grid">
            {properties.map((property) => {
              const image = property.images?.[0];
              return (
                <article className="property-card" key={property._id}>
                  <Link className="property-card-image-link" to={`/properties/${property._id}`} aria-label={`View ${property.title}`}>
                    <div className="property-image">
                      {image ? <img src={image} alt={property.title} loading="lazy" decoding="async" /> : <i className="bi bi-house-door" />}
                      {!property.isAvailable && <span className="sold-badge">Unavailable</span>}
                      <span className="property-image-type">{property.propertyType || "Rental"}</span>
                      <LikeButton
                        propertyId={property._id}
                        ownerId={property.owner?._id || property.owner}
                        className="lr-like-btn--overlay"
                        onToggle={(liked) => handleToggle(property._id, liked)}
                      />
                    </div>
                  </Link>
                  <div className="property-card-copy">
                    <div className="property-card-title-row">
                      <span className="property-city">{property.locality || property.city}</span>
                      <MiniHomeRating average={property.ratingAverage} count={property.ratingCount} />
                      {property.propertyId && <span className="property-id-tag">ID: {property.propertyId}</span>}
                    </div>
                    <h2><Link to={`/properties/${property._id}`}>{property.title}</Link></h2>
                    <p className="property-location"><i className="bi bi-geo-alt" /> {property.address || property.city}</p>
                  </div>
                  <div className="property-card-footer">
                    <strong>₹{Number(property.rent).toLocaleString("en-IN")} <small>/ month</small></strong>
                    <Link className="property-chat-btn" to={`/properties/${property._id}`}>View details <i className="bi bi-arrow-right" /></Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
