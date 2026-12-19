import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getProperty } from "../services/propertyApi";
import { useAuth } from "../context/AuthContext";

const PropertyDetails = () => {
  const { propertyId } = useParams();
  const [property, setProperty] = useState(null);
  const [error, setError] = useState("");
  const { user } = useAuth();

  useEffect(() => {
    getProperty(propertyId).then(({ property: listing }) => setProperty(listing)).catch(() => setError("This property could not be found."));
  }, [propertyId]);

  if (error) return <main className="dashboard-page"><div className="container py-5"><h1>Listing unavailable</h1><p>{error}</p><Link to="/properties">Browse properties</Link></div></main>;
  if (!property) return <main className="dashboard-page"><div className="container py-5"><div className="skeleton skeleton-title" /><div className="skeleton skeleton-chat" /></div></main>;

  const contactPath = user ? "/messages/chat" : `/login?redirect=/properties/${propertyId}`;
  const ownerName = [property.owner?.firstName, property.owner?.lastName].filter(Boolean).join(" ");
  const approximateLocation = [property.locality, property.city].filter(Boolean).join(", ");
  const mapQuery = approximateLocation || property.city;
  const mapEmbedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(mapQuery)}&z=14&output=embed`;
  const mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`;

  return <main className="dashboard-page"><div className="container py-5 property-details">
    <Link to="/properties" className="text-decoration-none"><i className="bi bi-arrow-left" /> Back to properties</Link>
    <div className="mt-3"><span className="property-city">{property.city}</span><h1>{property.title}</h1></div>
    {!property.isAvailable && <span className="sold-badge">Unavailable</span>}
    <p><i className="bi bi-geo-alt" /> {property.address}</p>
    <section className="property-details-map" aria-labelledby="property-map-title">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div><h2 id="property-map-title">Location on Google Maps</h2><p>{approximateLocation || property.city}</p></div>
        <a className="map-open-link" href={mapLink} target="_blank" rel="noreferrer">Check on Google Maps <i className="bi bi-box-arrow-up-right ms-1" /></a>
      </div>
      <div className="property-map-frame">
        <iframe title={`Google Maps location for ${property.title}`} src={mapEmbedUrl} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
      </div>
      <small>For privacy, the map shows the listed area rather than the exact address.</small>
    </section>
    {property.images?.map((image, index) => <img className="detail-image" key={image} src={image} alt={`${property.title} photo ${index + 1}`} />)}
    <div className="property-facts">
      {property.propertyType && <span>{property.propertyType}</span>}
      <span>{property.bedrooms} Bedrooms</span><span>{property.bathrooms} Bathrooms</span>
      {property.furnishing && <span>{property.furnishing}</span>}
      {property.sizeSqFt && <span>{property.sizeSqFt} sq. ft.</span>}
      <strong>₹{Number(property.rent).toLocaleString("en-IN")} / month</strong>
      {property.securityDeposit > 0 && <span>Deposit: ₹{Number(property.securityDeposit).toLocaleString("en-IN")}</span>}
      {property.maintenanceCharges > 0 && <span>Maintenance: ₹{Number(property.maintenanceCharges).toLocaleString("en-IN")}/month</span>}
      {property.availableFrom && <span>Available from {new Date(property.availableFrom).toLocaleDateString("en-IN")}</span>}
    </div>
    {ownerName && <p className="mt-3"><i className="bi bi-person-circle me-1" /> Listed by {ownerName}</p>}
    <p className="text-success fw-semibold"><i className="bi bi-patch-check-fill me-1" /> ₹0 Brokerage</p>
    <p className="detail-description">{property.description}</p>
    {property.isAvailable ? <Link className="signup-btn" to={contactPath} state={user ? { propertyId: property._id } : undefined}>Contact owner <i className="bi bi-chat-dots" /></Link> : <p className="sold-message">This property is no longer available.</p>}
  </div></main>;
};
export default PropertyDetails;
