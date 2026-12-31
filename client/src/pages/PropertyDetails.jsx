import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getProperty } from "../services/propertyApi";
import { useAuth } from "../context/AuthContext";
import { SkeletonRows } from "../components/LoadingStates";
import VerifiedBadge from "../components/VerifiedBadge";
import ProfilePhotoPreview from "../components/ProfilePhotoPreview";
import HomeRating from "../components/HomeRating";
import LikeButton from "../components/LikeButton";

const PropertyMap = lazy(() => import("../components/PropertyMap"));

const PropertyDetails = () => {
  const { propertyId } = useParams();
  const [property, setProperty] = useState(null);
  const [error, setError] = useState("");
  const [viewerIndex, setViewerIndex] = useState(null);
  const [zoom, setZoom] = useState(1);
  const { user } = useAuth();

  useEffect(() => {
    let active = true;
    setProperty(null);
    setError("");
    getProperty(propertyId)
      .then(({ property: listing }) => { if (active) setProperty(listing); })
      .catch(() => { if (active) setError("This property could not be found."); });
    return () => { active = false; };
  }, [propertyId, user?.activeRole, user?.id]);

  useEffect(() => {
    if (viewerIndex === null) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setViewerIndex(null);
      if (event.key === "ArrowRight") setViewerIndex((current) => (current + 1) % (property?.images?.length || 1));
      if (event.key === "ArrowLeft") setViewerIndex((current) => (current - 1 + (property?.images?.length || 1)) % (property?.images?.length || 1));
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [viewerIndex, property?.images?.length]);

  const ownListing = user && property && (property.owner?._id || property.owner) === user.id;
  if (ownListing && ["tenant", "buyer"].includes(user.activeRole || user.role)) {
    return <main className="dashboard-page"><div className="container py-5"><h1>Switch to owner mode to manage this listing</h1><Link to="/properties">Browse other properties</Link></div></main>;
  }
  if (error) return <main className="dashboard-page"><div className="container py-5"><h1>Listing unavailable</h1><p>{error}</p><Link to="/properties">Browse properties</Link></div></main>;
  if (!property) return (
    <main className="dashboard-page">
      <div className="container py-5 property-detail-skeleton" role="status" aria-busy="true">
        <span className="visually-hidden">Loading property details…</span>
        <div className="ui-skeleton loading-skeleton-line loading-skeleton-line--wide mb-4" />
        <div className="row g-4">
          <div className="col-lg-8">
            <div className="ui-skeleton property-detail-skeleton__image mb-4" />
            <SkeletonRows count={4} />
          </div>
          <div className="col-lg-4">
            <SkeletonRows count={3} />
          </div>
        </div>
      </div>
    </main>
  );

  const contactPath = user ? "/messages/chat" : `/login?redirect=/properties/${propertyId}`;
  const ownerName = [property.owner?.firstName, property.owner?.lastName].filter(Boolean).join(" ");
  const coordinates = property.location?.coordinates;
  const hasCoordinates = Array.isArray(coordinates) && coordinates.length === 2;
  const latitude = hasCoordinates ? coordinates[1] : "";
  const longitude = hasCoordinates ? coordinates[0] : "";
  const locationText = [property.locality, property.city].filter(Boolean).join(", ");
  const exactLocationText = property.address || locationText || property.city;
  const mapLink = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(exactLocationText)}`;
  const features = [
    { icon: "bi-door-open", value: property.propertyType === "PG" ? "PG rooms" : property.configuration || `${property.bedrooms} Bed`, label: "Configuration" },
    { icon: "bi-droplet", value: `${property.bathrooms} Bath`, label: "Bathrooms" },
    { icon: "bi-lamp", value: property.furnishing || "Unfurnished", label: "Furnishing" },
    { icon: "bi-calendar-check", value: property.availableFrom ? new Date(property.availableFrom).toLocaleDateString("en-IN") : "Immediately", label: "Available from" },
  ];

  return (
    <main className="dashboard-page property-detail-page">
      <div className="container py-4 py-lg-5">
        <Link to="/properties" className="property-back-link"><i className="bi bi-arrow-left" /> Back to properties</Link>
        <div className="property-detail-layout">
          <div className="property-detail-main">
            <header className="property-detail-header">
              <div>
                <span className="property-city">{property.propertyType || "Rental"} · {property.city}</span>
                <h1>{property.title}</h1>
                <p className="property-detail-address"><i className="bi bi-geo-alt" /> {property.address || locationText}</p>
              </div>
              <div className="property-detail-meta">
                <LikeButton
                  propertyId={property._id}
                  ownerId={property.owner?._id || property.owner}
                  showLabel
                />
                {property.propertyId && <span><i className="bi bi-hash" /> ID {property.propertyId}</span>}
                {property.views > 0 && <span><i className="bi bi-eye" /> {property.views} views</span>}
              </div>
            </header>

            <section className={`property-gallery ${property.images?.length > 1 ? "has-gallery" : ""} ${property.images?.length === 2 ? "image-count-2" : property.images?.length > 2 ? "image-count-many" : ""}`} aria-label="Property photos">
              {property.images?.length ? property.images.slice(0, 5).map((image, index) => (
                <button type="button" className="property-gallery-image" key={image} onClick={() => { setViewerIndex(index); setZoom(1); }} aria-label={`Open photo ${index + 1} of ${property.title}`}>
                  <img src={image} alt={`${property.title} photo ${index + 1}`} />
                  <span><i className="bi bi-arrows-fullscreen" /> View photo</span>
                </button>
              )) : <div className="property-gallery-empty"><i className="bi bi-house-door" /><span>No photos available</span></div>}
            </section>

            <section className="property-detail-features" aria-label="Property highlights">
              {features.map((feature) => (
                <div className="property-feature" key={feature.label}>
                  <i className={`bi ${feature.icon}`} />
                  <strong>{feature.value}</strong>
                  <span>{feature.label}</span>
                </div>
              ))}
            </section>

            <section className="property-detail-section">
              <h2>Highlights</h2>
              <p className="property-section-subtitle">What makes this listing stand out</p>
              <div className="property-highlight-pills">
                <span><i className="bi bi-patch-check" /> ₹0 brokerage</span>
                {property.propertyType && <span><i className="bi bi-house-check" /> {property.propertyType}</span>}
                {property.securityDeposit === 0 && <span><i className="bi bi-shield-check" /> No deposit listed</span>}
              </div>
            </section>

            {property.propertyType === "PG" && property.roomTypes?.length > 0 && (
              <section className="property-detail-section" aria-label="PG room and bed availability">
                <h2>PG sharing options and availability</h2>
                <p className="property-section-subtitle">
                  Rooms are assigned a sharing type when a booking is confirmed.
                  {property.pgAvailability?.unassignedRooms ? ` ${property.pgAvailability.unassignedRooms} room(s) are currently unassigned.` : " Availability is updated from active bed bookings."}
                </p>
                <div className="property-highlight-pills">
                  {property.roomTypes.map((roomType) => (
                    <span key={roomType.sharingType}>
                      {({ single: "Single", double: "Double", triple: "Triple", quadruple: "Four" })[roomType.sharingType]} sharing · capacity {roomType.capacity}
                      {" · "}₹{Number(roomType.rent).toLocaleString("en-IN")} / person / month
                      {" · "}{roomType.availableBeds} available bed(s)
                      {" · "}Deposit ₹{Number(roomType.securityDeposit || 0).toLocaleString("en-IN")}
                      {roomType.airConditioning ? " · AC" : " · Non-AC"}
                      {roomType.wifi ? " · Wi-Fi" : ""}
                      {roomType.foodAvailable ? " · Food available" : ""}
                      {roomType.furnishing ? ` · ${roomType.furnishing}` : ""}
                      {roomType.additionalFacilities ? ` · ${roomType.additionalFacilities}` : ""}
                      {roomType.photos?.map((photo) => <img className="pg-room-type-photo" key={photo} src={photo} alt={`${roomType.sharingType} sharing room`} loading="lazy" />)}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {property.propertyType === "PG" && property.roomCapacities?.length > 0 && (
              <section className="property-detail-section" aria-label="PG room availability">
                <h2>PG rooms and sharing rents</h2>
                <p className="property-section-subtitle">A room remains available until the selected sharing arrangement is full</p>
                <div className="property-highlight-pills">
                  {property.roomCapacities.map((room) => <span key={room.capacity}>
                    {room.capacity}-person rooms · {room.availableRooms} of {room.totalRooms} not full
                    {room.partialOccupancies?.map((partial) => (
                      <span key={partial.sharing}> · {partial.occupants}/{({ single: 1, double: 2, triple: 3, quadruple: 4 })[partial.sharing]} {partial.sharing} sharing filled</span>
                    ))}
                  </span>)}
                  {property.sharingRates?.map((option) => (
                    <span key={option.sharing}>
                      {({ single: "Single", double: "Double", triple: "Three", quadruple: "Four" })[option.sharing]} sharing · ₹{Number(option.rent).toLocaleString("en-IN")} / person / month
                    </span>
                  ))}
                </div>
              </section>
            )}
            {property.propertyType === "PG" && !property.roomCapacities?.length && property.roomOptions?.length > 0 && (
              <section className="property-detail-section" aria-label="PG room availability">
                <h2>PG sharing options</h2>
                <div className="property-highlight-pills">
                  {property.roomOptions.map((option) => <span key={option.sharing}>{({ single: "Single", double: "Double", triple: "Three", quadruple: "Four" })[option.sharing]} sharing · ₹{Number(option.rent).toLocaleString("en-IN")}/month · {option.availableRooms} available</span>)}
                </div>
              </section>
            )}

            {property.amenities?.length > 0 && (
              <section className="property-detail-section" aria-label="Amenities and features">
                <h2>Amenities &amp; features</h2>
                <p className="property-section-subtitle">Features selected by the owner</p>
                <div className="property-highlight-pills">
                  {property.amenities.map((amenity) => <span key={amenity}><i className="bi bi-check2-circle" /> {amenity}</span>)}
                </div>
              </section>
            )}

            <section className="property-detail-section">
              <h2>About this property</h2>
              <p className="property-detail-description">{property.description}</p>
            </section>

            <section className="property-detail-section property-specifications">
              <h2>Property details</h2>
              <p className="property-section-subtitle">Details provided by the owner</p>
              <dl>
                <div><dt>Property type</dt><dd>{property.propertyType || "Rental home"}</dd></div>
                <div><dt>Configuration</dt><dd>{property.propertyType === "PG" ? "Paying guest" : property.configuration || `${property.bedrooms} Bedrooms`}</dd></div>
                <div><dt>Bathrooms</dt><dd>{property.bathrooms}</dd></div>
                {property.furnishing && <div><dt>Furnishing</dt><dd>{property.furnishing}</dd></div>}
                {property.sizeSqFt && <div><dt>Area</dt><dd>{property.sizeSqFt} sq. ft.</dd></div>}
                {property.securityDeposit > 0 && <div><dt>Security deposit</dt><dd>₹{Number(property.securityDeposit).toLocaleString("en-IN")}</dd></div>}
                {property.maintenanceCharges > 0 && <div><dt>Maintenance</dt><dd>₹{Number(property.maintenanceCharges).toLocaleString("en-IN")} / month</dd></div>}
                <div><dt>Available from</dt><dd>{property.availableFrom ? new Date(property.availableFrom).toLocaleDateString("en-IN") : "Immediately"}</dd></div>
              </dl>
            </section>

            <section className="property-detail-section property-detail-map" aria-labelledby="property-map-title">
              <div className="property-map-header">
                <div><h2 id="property-map-title">Exact property location</h2><p>{exactLocationText} — location selected by the owner</p></div>
                <a className="map-open-link" href={mapLink} target="_blank" rel="noreferrer">Open in Maps <i className="bi bi-box-arrow-up-right ms-1" /></a>
              </div>
              {hasCoordinates ? (
                <Suspense fallback={<div className="property-map-frame map-empty ui-skeleton" aria-label="Loading map" />}>
                  <PropertyMap latitude={latitude} longitude={longitude} height={300} zoom={17} />
                </Suspense>
              ) : (
                <div className="property-map-frame">
                  <iframe title={`Map showing ${exactLocationText}`} src={`https://maps.google.com/maps?q=${encodeURIComponent(exactLocationText)}&z=17&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
                </div>
              )}
              <small>{hasCoordinates ? "Exact location selected by the property owner." : "Map location based on the property address."}</small>
            </section>

            <HomeRating
              propertyId={property._id}
              initialAverage={property.ratingAverage || 0}
              initialCount={property.ratingCount || 0}
            />
          </div>

          <aside className="property-contact-column">
            <section className="property-contact-card">
              <div className="property-rent">
                {property.propertyType === "PG" ? "From " : ""}₹{Number(property.rent).toLocaleString("en-IN")} <small>/ month</small>
              </div>
              <div className="property-rent-meta">
                <div><span>Deposit</span><strong>{property.securityDeposit > 0 ? `₹${Number(property.securityDeposit).toLocaleString("en-IN")}` : "—"}</strong></div>
                <div><span>Move-in</span><strong>{property.availableFrom ? new Date(property.availableFrom).toLocaleDateString("en-IN") : "Immediately"}</strong></div>
              </div>
              {ownListing ? <Link className="property-contact-primary" to="/seller/properties">Manage my listings</Link> : property.isAvailable ? (
                <Link
                  className="property-contact-primary"
                  to={contactPath}
                  state={user ? { propertyId: property._id, bookPg: property.propertyType === "PG" } : undefined}
                >
                  <i className={property.propertyType === "PG" ? "bi bi-door-open-fill" : "bi bi-telephone-fill"} />
                  {property.propertyType === "PG" ? "Choose sharing & book" : "Contact owner"}
                </Link>
              ) : <p className="sold-message"><i className="bi bi-house-lock me-1" />{property.bookingStatus === "booked_offline" ? "This property was booked offline by the owner." : "Already booked by someone."}</p>}
              {ownerName && <p className="property-owner-line">
                {property.owner?.profilePicture
                  ? <ProfilePhotoPreview className="property-owner-avatar" alt={ownerName} src={property.owner.profilePicture} />
                  : <i className="bi bi-person-circle" />}
                <span>Listed by {ownerName} {property.owner?.isPhoneVerified && <VerifiedBadge />}</span>
              </p>}
              <p className="property-brokerage-note"><i className="bi bi-shield-check" /> No brokerage on this listing.</p>
            </section>
            <p className="property-safety-note"><i className="bi bi-exclamation-shield" /> Never pay a token or advance before visiting the property in person.</p>
          </aside>
        </div>
      </div>
      {viewerIndex !== null && property.images?.[viewerIndex] && (
        <div className="property-image-viewer" role="dialog" aria-modal="true" aria-label="Property photo viewer" onClick={() => setViewerIndex(null)}>
          <button type="button" className="property-viewer-close" onClick={() => setViewerIndex(null)} aria-label="Close photo viewer"><i className="bi bi-x-lg" /></button>
          <div className="property-viewer-content" onClick={(event) => event.stopPropagation()}>
            <div className="property-viewer-toolbar">
              <span>{viewerIndex + 1} / {property.images.length}</span>
              <div>
                <button type="button" onClick={() => setZoom((current) => Math.max(1, current - 0.25))} aria-label="Zoom out"><i className="bi bi-zoom-out" /></button>
                <button type="button" onClick={() => setZoom((current) => Math.min(3, current + 0.25))} aria-label="Zoom in"><i className="bi bi-zoom-in" /></button>
                <button type="button" onClick={() => setZoom(1)} aria-label="Reset zoom"><i className="bi bi-arrows-angle-contract" /></button>
              </div>
            </div>
            <div className="property-viewer-stage">
              <img src={property.images[viewerIndex]} alt={`${property.title} photo ${viewerIndex + 1}`} style={{ transform: `scale(${zoom})` }} />
            </div>
            {property.images.length > 1 && (
              <>
                <button type="button" className="property-viewer-nav previous" onClick={() => { setViewerIndex((current) => (current - 1 + property.images.length) % property.images.length); setZoom(1); }} aria-label="Previous photo"><i className="bi bi-chevron-left" /></button>
                <button type="button" className="property-viewer-nav next" onClick={() => { setViewerIndex((current) => (current + 1) % property.images.length); setZoom(1); }} aria-label="Next photo"><i className="bi bi-chevron-right" /></button>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
};

export default PropertyDetails;
