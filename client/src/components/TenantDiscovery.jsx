import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getProperties } from "../services/propertyApi";
import { MiniHomeRating } from "./HomeRating";
import LikeButton from "./LikeButton";
import "./TenantDiscovery.css";

const BUDGET_CARDS = [
  { maxRent: 8000, label: "8K", tone: "mint" },
  { maxRent: 10000, label: "10K", tone: "rose" },
  { maxRent: 15000, label: "15K", tone: "lavender" },
  { maxRent: 20000, label: "20K", tone: "amber" },
];

const POPULAR_CITIES = [
  { name: "Bengaluru", tag: "IT Hub", gradient: "linear-gradient(135deg, #0b5d56, #1f8a7e)" },
  { name: "Hyderabad", tag: "HITEC City", gradient: "linear-gradient(135deg, #1b3b5c, #2f6c8e)" },
  { name: "Mumbai", tag: "Coastal", gradient: "linear-gradient(135deg, #2b4560, #00796e)" },
  { name: "Delhi", tag: "NCR", gradient: "linear-gradient(135deg, #3c3a6e, #215f7c)" },
  { name: "Noida", tag: "Tech Zone", gradient: "linear-gradient(135deg, #0f4c5c, #2c7a7b)" },
  { name: "Pune", tag: "Students", gradient: "linear-gradient(135deg, #264653, #2a9d8f)" },
  { name: "Chennai", tag: "OMR", gradient: "linear-gradient(135deg, #184e77, #168aad)" },
  { name: "Kolkata", tag: "Heritage", gradient: "linear-gradient(135deg, #2f3e46, #52796f)" },
];

const TENANT_TOOLS = [
  { title: "Location AI", subtitle: "Smart match", icon: "bi-stars", to: "/buyer/location-intelligence", accent: true },
  { title: "Liked homes", subtitle: "Favourites", icon: "bi-heart", to: "/buyer/liked" },
  { title: "Browse PGs", subtitle: "Shared rooms", icon: "bi-door-open", to: "/properties?propertyType=PG" },
  { title: "Browse Flats", subtitle: "1–3 BHK", icon: "bi-building", to: "/properties?propertyType=Flat" },
  { title: "Under ₹8K", subtitle: "Budget stays", icon: "bi-wallet2", to: "/properties?maxRent=8000" },
  { title: "My Chats", subtitle: "Talk direct", icon: "bi-chat-dots", to: "/messages" },
];

const WHY_ITEMS = [
  { icon: "bi-tag", title: "₹0 brokerage", text: "Connect straight with property owners with no middleman fees." },
  { icon: "bi-patch-check", title: "Verified accounts", text: "Mobile-verified owners and real listing details before you visit." },
  { icon: "bi-stars", title: "AI location match", text: "Find PGs near college or office with real Google Routes & nearby places." },
  { icon: "bi-chat-heart", title: "Direct chat & offers", text: "Bargain rent, confirm rooms, and track bookings all in one place." },
];

const DiscoveryCard = ({ property }) => {
  const image = property.images?.[0];
  const photoCount = property.images?.length || 0;
  const locality = [property.locality, property.city].filter(Boolean).join(", ");
  const hasPg = property.propertyType === "PG";

  return (
    <Link to={`/properties/${property._id}`} className="td-card">
      <div className="td-card__media">
        {image ? (
          <img src={image} alt={property.title} loading="lazy" decoding="async" />
        ) : (
          <div className="td-card__placeholder"><i className="bi bi-house-door" /></div>
        )}
        {property.propertyId && (
          <span className="td-card__pid">{property.propertyId}</span>
        )}
        {photoCount > 0 && (
          <span className="td-card__photos"><i className="bi bi-images" /> {photoCount}</span>
        )}
        {!property.isAvailable && (
          <span className="td-card__unavail">Booked</span>
        )}
        <LikeButton
          propertyId={property._id}
          ownerId={property.owner?._id || property.owner}
          className="lr-like-btn--overlay"
        />
      </div>
      <div className="td-card__body">
        <div className="td-card__price-row">
          <strong>₹{Number(property.rent).toLocaleString("en-IN")}</strong>
          <small>/month</small>
        </div>
        <h3 className="td-card__title">{property.title}</h3>
        <p className="td-card__loc">
          <i className="bi bi-geo-alt" /> {locality || property.city || "India"}
        </p>
        <div className="td-card__meta">
          <span className="td-pill">{hasPg ? "PG" : (property.configuration || property.propertyType || "Home")}</span>
          <MiniHomeRating average={property.ratingAverage} count={property.ratingCount} />
        </div>
      </div>
    </Link>
  );
};

export default function TenantDiscovery({ user }) {
  const [recentHomes, setRecentHomes] = useState([]);
  const [pgListings, setPgListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const city = user?.city?.trim() || "";

  useEffect(() => {
    let active = true;
    const hideOwn = (items = []) => items.filter((item) => (item.owner?._id || item.owner) !== user?.id);

    Promise.allSettled([
      getProperties({ ...(city ? { city } : {}), limit: 8, page: 1 }),
      getProperties({ propertyType: "PG", limit: 8, page: 1 }),
    ]).then(([homesRes, pgRes]) => {
      if (!active) return;
      if (homesRes.status === "fulfilled") {
        const list = hideOwn(homesRes.value?.properties || []);
        setRecentHomes(list);
      }
      if (pgRes.status === "fulfilled") {
        setPgListings(hideOwn(pgRes.value?.properties || []));
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [city, user?.id]);

  // Fall back to PG list if user's city has zero separate results yet.
  const featuredHomes = recentHomes.length ? recentHomes : pgListings;

  return (
    <div className="td-wrap">
      {/* 1. Horizontal Marketplace Showcase */}
      <section className="td-section" aria-labelledby="td-homes-heading">
        <div className="td-section-head">
          <div>
            <h2 id="td-homes-heading">{city ? `Homes & PGs in ${city}` : "Explore homes & PGs"}</h2>
            <p>Popular available listings right now</p>
          </div>
          <Link to={city ? `/properties?city=${encodeURIComponent(city)}` : "/properties"} className="td-see-all">
            See all <i className="bi bi-arrow-right" />
          </Link>
        </div>

        {loading ? (
          <div className="td-rail">
            {[1, 2, 3, 4].map((idx) => (
              <div className="td-card td-card--skeleton" key={idx}>
                <div className="td-card__media ui-skeleton" />
                <div className="td-card__body">
                  <div className="ui-skeleton loading-skeleton-line mb-2" />
                  <div className="ui-skeleton loading-skeleton-line loading-skeleton-line--wide" />
                </div>
              </div>
            ))}
          </div>
        ) : featuredHomes.length > 0 ? (
          <div className="td-rail">
            {featuredHomes.map((property) => (
              <DiscoveryCard property={property} key={property._id} />
            ))}
          </div>
        ) : (
          <div className="td-empty-inline">
            No listings available yet — check back soon or try <Link to="/properties">all locations</Link>.
          </div>
        )}
      </section>

      {/* 2. What's your budget? */}
      <section className="td-section" aria-labelledby="td-budget-heading">
        <h2 id="td-budget-heading" className="td-subheading">What&apos;s your budget?</h2>
        <div className="td-budget-grid">
          {BUDGET_CARDS.map((card) => (
            <Link
              key={card.maxRent}
              to={`/properties?maxRent=${card.maxRent}`}
              className={`td-budget-card td-budget-card--${card.tone}`}
            >
              <span>Up to</span>
              <strong>{card.label}</strong>
              <i className="bi bi-arrow-right-short" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* 3. PGs & Shared Rooms */}
      {!loading && pgListings.length > 0 && (
        <section className="td-section" aria-labelledby="td-pg-heading">
          <div className="td-section-head">
            <div>
              <h2 id="td-pg-heading">PGs &amp; shared rooms</h2>
              <p>Compare sharing rents, amenities &amp; home ratings</p>
            </div>
            <Link to="/properties?propertyType=PG" className="td-see-all">
              See all <i className="bi bi-arrow-right" />
            </Link>
          </div>
          <div className="td-rail">
            {pgListings.map((property) => (
              <DiscoveryCard property={property} key={`pg-${property._id}`} />
            ))}
          </div>
        </section>
      )}

      {/* 4. Quick Tools Strip */}
      <section className="td-section td-tools-panel" aria-labelledby="td-tools-heading">
        <h2 id="td-tools-heading" className="td-subheading mb-3">Quick tools</h2>
        <div className="td-tools-grid">
          {TENANT_TOOLS.map((tool) => (
            <Link
              key={tool.title}
              to={tool.to}
              className={`td-tool-item ${tool.accent ? "is-accent" : ""}`}
            >
              <span className="td-tool-icon">
                <i className={`bi ${tool.icon}`} />
              </span>
              <strong>{tool.title}</strong>
              <small>{tool.subtitle}</small>
            </Link>
          ))}
        </div>
      </section>

      {/* 5. Explore Popular Cities */}
      <section className="td-section" aria-labelledby="td-cities-heading">
        <h2 id="td-cities-heading" className="td-subheading mb-3">Explore popular cities</h2>
        <div className="td-cities-grid">
          {POPULAR_CITIES.map((item) => (
            <Link
              key={item.name}
              to={`/properties?city=${encodeURIComponent(item.name)}`}
              className="td-city-card"
            >
              <span className="td-city-art" style={{ background: item.gradient }}>
                <i className="bi bi-buildings" aria-hidden="true" />
                <small>{item.tag}</small>
              </span>
              <strong>{item.name}</strong>
            </Link>
          ))}
        </div>
      </section>

      {/* 6. Why LetsRento */}
      <section className="td-section td-why" aria-labelledby="td-why-heading">
        <h2 id="td-why-heading" className="td-subheading text-center mb-4">Why LetsRento</h2>
        <div className="td-why-grid">
          {WHY_ITEMS.map((item) => (
            <div className="td-why-item" key={item.title}>
              <span className="td-why-icon">
                <i className={`bi ${item.icon}`} />
              </span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
