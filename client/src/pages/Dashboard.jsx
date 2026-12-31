import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getMyOrders, getMyProperties, getConversations, getNotifications, markNotificationRead } from "../services/propertyApi";
import { SkeletonRows } from "../components/LoadingStates";
import { ThreadRow, DealRow, timeLabel, moveDate, chatPath } from "./Threads";
import { useFeed } from "./useFeed";
import VerifiedBadge from "../components/VerifiedBadge";
import TenantDiscovery from "../components/TenantDiscovery";

const loadDeals = () => getMyOrders("dashboard");
const INITIAL_DEALS_LIMIT = 4;

function Dashboard({ role }) {
  const { user } = useAuth();
  const owner = role === "seller";
  const [listings, setListings] = useState(null);
  const [tab, setTab] = useState("All");
  const [showAllDeals, setShowAllDeals] = useState(false);
  const deals = useFeed(loadDeals);
  const chats = useFeed(getConversations);
  const activity = useFeed(getNotifications, 20000);
  const orders = deals.data?.orders || [];
  const confirmed = orders.filter((order) => order.status === "confirmed");
  const history = orders.filter((order) => order.status === "cancelled");
  const offers = orders.filter((order) => ["pending", "accepted"].includes(order.status));
  const visible = tab === "Confirmed" ? confirmed : tab === "Offers" ? offers : tab === "History" ? history : orders;
  const displayedDeals = showAllDeals ? visible : visible.slice(0, INITIAL_DEALS_LIMIT);
  const hiddenDealsCount = Math.max(0, visible.length - INITIAL_DEALS_LIMIT);
  const threads = (chats.data?.conversations || []).filter((item) => item.isOwner === owner);
  const unread = threads.reduce((sum, item) => sum + item.unread, 0);
  const action = offers.find((order) => order.status === (owner ? "pending" : "accepted"));
  const today = new Date().toLocaleDateString("sv-SE");
  const upcoming = confirmed.filter((item) => item.moveInDate?.slice(0, 10) >= today)
    .sort((a, b) => a.moveInDate.localeCompare(b.moveInDate))[0];
  const focus = action || upcoming;
  const activityPath = (item) => {
    if (item.type === "account_security") return "/profile";
    if (!item.property?._id || item.type === "donation_received") return "/notifications";
    if (item.type.startsWith("property_")) return "/properties/" + item.property._id;
    return chatPath(item.property._id, item.actor?._id);
  };
  const activities = activity.data?.notifications?.slice(0, 3) || [];

  useEffect(() => {
    let active = true;
    if (owner) getMyProperties().then(({ properties }) => {
      if (active) setListings(properties);
    }).catch(() => { if (active) setListings(false); });
    return () => { active = false; };
  }, [owner]);

  return <main className="lr-space">
    <div className="lr-home">
      <header className="lr-heading">
        <div><span className="lr-kicker">{owner ? "Owner" : "Tenant"} dashboard</span>
          <h1>Hi, {user?.firstName || "there"} {user?.isPhoneVerified && <VerifiedBadge />}</h1></div>
        <Link className="lr-action lr-primary" to={owner ? "/seller/new-property" : "/properties"}>
          <i className={"bi " + (owner ? "bi-plus-lg" : "bi-search")} />{owner ? "Add listing" : "Find homes"}
        </Link>
      </header>
      <section className="lr-overview" aria-label="Your rental overview">
        <div className="lr-feature">
          <div className="lr-kicker">{action ? "Your next step" : upcoming ? "Upcoming move-in" : owner ? "Your portfolio" : "Your search"}</div>
          <h2>{action ? (owner ? "Review a new offer" : "Ready to confirm?") : upcoming ? moveDate(upcoming.moveInDate)
            : owner ? listings === false ? "Manage your listings" : listings?.length ? listings.filter((item) => item.isAvailable).length + " of " + listings.length + " listings available" : listings ? "List your first home" : "Your listings"
            : user?.city ? "Explore homes in " + user.city : "Find a place to call home"}</h2>
          <p>{focus ? focus.propertyTitle : owner ? "Update availability, photos and rental details." : "Compare rent and talk directly with owners."}</p>
          <Link to={focus ? chatPath(focus.propertyId, focus.participant?._id) : owner ? (listings && !listings.length ? "/seller/new-property" : "/seller/properties") : "/properties"}>
            {focus ? "Open conversation" : owner ? listings && !listings.length ? "Add property" : "Manage listings" : "Browse homes"} <i className="bi bi-arrow-right" />
          </Link>
          <svg className="lr-skyline" aria-hidden="true" viewBox="0 0 250 164" fill="none">
            <circle cx="156" cy="92" r="90" fill="currentColor" opacity=".12" />
            <circle cx="207" cy="46" r="19" fill="currentColor" opacity=".47" />
            <g stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
              <path d="M20 164V119L62 89l43 30v45M33 121v43m19 0v-25h21v25m32-42 13-12" />
              <path d="M89 107V42l54-25v76m0-76 24 13v45M103 60l25-11m-25 29 25-11m-25 29 25-11" />
              <path d="M115 116l60-46 61 46m-108-7v55m96 0v-55m-80 55v-38h20v38m18-38h24v18h-24z" />
            </g>
          </svg>
        </div>
        <div className="lr-stats lr-panel">
          <button onClick={() => setTab("Confirmed")}><i className="bi bi-house-check" /><strong>{deals.data ? confirmed.length : "—"}</strong><span>Confirmed deals</span></button>
          <button onClick={() => setTab("Offers")}><i className="bi bi-file-earmark-text" /><strong>{deals.data ? offers.length : "—"}</strong><span>Open offers</span></button>
          <Link to="/messages"><i className="bi bi-chat-dots" /><strong>{chats.data ? unread : "—"}</strong><span>Unread messages</span></Link>
        </div>
      </section>

      <div className="lr-columns">
        <div>
          <section className="lr-panel">
            <div className="lr-section-head"><h2>My deals</h2><i className="bi bi-key" /></div>
            <div className="lr-filters px-3">{["All", "Offers", "Confirmed", "History"].map((value) =>
              <button type="button" key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setShowAllDeals(false); }}>{value}</button>)}</div>
            {deals.error && <p role="alert" className="p-3">{deals.error}</p>}
            {!deals.data && !deals.error ? <div className="p-3"><SkeletonRows count={2} /></div> :
              visible.length ? <>
                {displayedDeals.map((order) => <DealRow key={order.id} order={order} />)}
                {hiddenDealsCount > 0 && (
                  <div className="p-3 border-top text-center">
                    <button
                      type="button"
                      className="btn btn-outline-primary btn-sm"
                      onClick={() => setShowAllDeals((prev) => !prev)}
                    >
                      {showAllDeals ? (
                        <><i className="bi bi-chevron-up me-1" /> Show less</>
                      ) : (
                        <><i className="bi bi-chevron-down me-1" /> See more ({hiddenDealsCount} more)</>
                      )}
                    </button>
                  </div>
                )}
              </> :
              <div className="lr-empty"><i className="bi bi-house-heart" /><h3>{tab === "Confirmed" ? "No confirmed deals yet" : tab === "History" ? "No cancelled bookings yet" : "No offers here yet"}</h3>
                <p>{owner ? "Offers from tenants will appear here." : "Open a property chat to make an offer."}</p>
                <Link to={owner ? "/seller/properties" : "/properties"}>{owner ? "View my listings" : "Explore properties"}</Link>
              </div>}
          </section>
          <section className="lr-panel">
            <div className="lr-section-head"><h2>Recent chats</h2><Link to="/messages">All chats <i className="bi bi-arrow-up-right" /></Link></div>
            {chats.error && <p className="p-3">{chats.error}</p>}
            {threads.slice(0, 3).map((item) => <ThreadRow item={item} key={item.propertyId + item.participant._id} />)}
            {chats.data && !threads.length && <p className="lr-note">New conversations will appear here.</p>}
          </section>
        </div>
        <aside>
          <section className="lr-panel">
            <div className="lr-section-head"><h2>Activity</h2><Link to="/notifications">View all</Link></div>
            {activity.error && <p className="p-3">{activity.error}</p>}
            {activities.map((item) => <Link className="lr-row lr-activity" key={item._id} to={activityPath(item)}
              onClick={() => {
                if (!item.readAt) markNotificationRead(item._id)
                  .then(() => window.dispatchEvent(new Event("letsrento:notifications-updated")))
                  .catch(() => {});
              }}>
              <i className={"bi " + (item.readAt ? "bi-bell" : "bi-bell-fill")} />
              <span>{item.text}<small>{item.property?.title} · {timeLabel(item.createdAt)}</small></span>
            </Link>)}
            {activity.data && !activities.length && <p className="lr-note">No updates yet.</p>}
          </section>
          <Link className="lr-panel lr-alert-link" to="/notifications">
            <i className="bi bi-phone-vibrate" /><span><strong>Message alerts</strong><small>Manage sound and device notifications</small></span><i className="bi bi-chevron-right" />
          </Link>
        </aside>
      </div>
      {!owner && <TenantDiscovery user={user} />}
    </div>
  </main>;
}

export default Dashboard;
