import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getMyProperties, getNotifications, markNotificationRead } from "../services/propertyApi";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

const Dashboard = ({ role }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isBuyer = role === "buyer";
  const [listingCount, setListingCount] = useState(undefined);
  const [activities, setActivities] = useState([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [openingActivityId, setOpeningActivityId] = useState("");

  useEffect(() => {
    let active = true;
    if (!isBuyer) {
      getMyProperties()
        .then(({ properties }) => { if (active) setListingCount(properties.length); })
        .catch(() => { if (active) setListingCount(null); });
    }

    const loadActivity = () => {
      getNotifications()
        .then(({ notifications }) => {
          if (active) {
            setActivities((notifications || []).slice(0, 4));
            setActivityError("");
          }
        })
        .catch((error) => {
          if (active) setActivityError(error.response?.data?.message || "Could not load recent activity.");
        })
        .finally(() => { if (active) setActivityLoading(false); });
    };
    loadActivity();
    const timer = window.setInterval(loadActivity, 30000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isBuyer]);

  const openActivity = async (item) => {
    try {
      setOpeningActivityId(item._id);
      if (!item.readAt) {
        await markNotificationRead(item._id);
        window.dispatchEvent(new Event("letsrento:notifications-updated"));
      }
    } catch {
      setActivityError("Could not update notification status.");
    } finally {
      setOpeningActivityId("");
    }

    if (item.property?._id) {
      navigate("/messages/chat", {
        state: { propertyId: item.property._id, participant: item.actor?._id || "" },
      });
    } else {
      navigate("/notifications");
    }
  };

  const isOwnerHasListings = listingCount > 0;
  const showFirstListingPrompt = listingCount === 0;

  return (
    <main className="dashboard-page bg-light min-vh-100">
      <div className="container py-5">
        <header className="mb-5">
          <span className="badge bg-primary-subtle text-primary text-uppercase px-3 py-2 rounded-pill fw-semibold mb-2">
            {isBuyer ? "Renter Hub" : "Owner Console"}
          </span>
          <h1 className="display-5 fw-bold text-dark tracking-tight">
            Welcome back, <span className="text-primary">{user?.firstName || "there"}</span>.
          </h1>
          <p className="lead text-muted col-lg-7 p-0 m-0">
            {isBuyer
              ? "Start exploring premium homes, track your applications, and match your next move."
              : "Track your active listings, monitor recent conversations, and close deals faster."}
          </p>
        </header>

        <div className="row g-4">
          <div className="col-12 col-lg-8">
            <div className="card border-0 shadow-sm p-4 p-md-5 bg-white rounded-4 h-100 position-relative overflow-hidden">
              <div className="position-absolute end-0 top-0 translate-middle-y opacity-10 text-primary d-none d-sm-block" style={{ fontSize: "12rem", marginRight: "-2rem" }}>
                <i className={`bi ${isBuyer ? "bi-search-heart" : "bi-house-add"}`} />
              </div>
              <div className="position-relative z-1 max-w-md">
                <div className="bg-primary-subtle text-primary p-3 rounded-3 d-inline-block mb-4">
                  <i className={`bi ${isBuyer ? "bi-search-heart" : "bi-house-add"} fs-3`} />
                </div>

                <h2 className="h3 fw-bold text-dark mb-2">
                  {isBuyer
                    ? "Find your next dream home"
                    : showFirstListingPrompt
                      ? "List your first property"
                      : isOwnerHasListings
                        ? "Your listings are live"
                        : "Manage your listings"}
                </h2>
                <p className="text-muted mb-4">
                  {!isBuyer && listingCount === undefined
                    ? <span className="ui-skeleton dashboard-count-skeleton" aria-label="Loading listings" />
                    : isBuyer
                    ? "Browse available homes, review the details, and contact owners when you are ready."
                    : showFirstListingPrompt
                      ? "Publish a property to reach renters. Your chats and accepted offers will appear in their own sections."
                      : isOwnerHasListings
                        ? `You have ${listingCount} ${listingCount === 1 ? "property" : "properties"} listed. Keep track of renter conversations and accepted offers from your workspace.`
                        : "Open your listings to manage properties and review recent activity."}
                </p>

                {isBuyer ? (
                  <Link className="btn btn-primary btn-lg rounded-3 px-4 shadow-sm fw-semibold d-inline-flex align-items-center gap-2" to="/properties">
                    Explore Listings <i className="bi bi-arrow-right" />
                  </Link>
                ) : (
                  <div className="d-flex flex-wrap gap-2">
                    <Link className="btn btn-primary btn-lg rounded-3 px-4 shadow-sm fw-semibold d-inline-flex align-items-center gap-2" to={showFirstListingPrompt ? "/seller/new-property" : "/seller/properties"}>
                      {showFirstListingPrompt ? "Get Started Now" : "Manage listings"} <i className="bi bi-arrow-right" />
                    </Link>
                    {isOwnerHasListings && <Link className="btn btn-outline-primary btn-lg rounded-3 px-4" to="/seller/new-property">Post another property</Link>}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="col-12 col-lg-4">
            <div className="d-flex flex-column gap-4 h-100">
              <section className="card border-0 shadow-sm p-4 bg-white rounded-4 flex-grow-1">
                <div className="d-flex justify-content-between align-items-start gap-2 mb-3">
                  <div>
                    <h2 className="h5 fw-bold m-0">Recent Activity</h2>
                    <p className="small text-muted mb-0 mt-1">Messages and offer updates</p>
                  </div>
                  <Link to="/notifications" className="text-decoration-none small fw-semibold">View all</Link>
                </div>

                {activityLoading ? (
                  <SkeletonRows count={4} className="dashboard-activity-skeleton" />
                ) : activities.length ? (
                  <div className="dashboard-activity-list">
                    {activities.map((item) => (
                      <button className="dashboard-activity-item" type="button" key={item._id} onClick={() => openActivity(item)} disabled={openingActivityId === item._id} aria-busy={openingActivityId === item._id}>
                        <span className={`dashboard-activity-icon ${item.readAt ? "" : "is-unread"}`}><i className={`bi ${item.type === "message_received" ? "bi-chat-dots" : "bi-house-check"}`} /></span>
                        <span className="dashboard-activity-copy">
                          <strong>{item.text}</strong>
                          <small>{item.property?.title || "Rental activity"} · {new Date(item.createdAt).toLocaleDateString()}</small>
                        </span>
                        {openingActivityId === item._id
                          ? <span className="spinner-border spinner-border-sm" role="status" aria-label="Opening activity" />
                          : !item.readAt && <span className="activity-unread-dot" aria-label="Unread" />}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-3 my-auto">
                    <div className="text-muted mb-2"><i className="bi bi-chat-left-dots fs-3" /></div>
                    <p className="small text-muted m-0">{activityError || "New messages and offer updates will appear here."}</p>
                  </div>
                )}

                <Link to="/messages" className="btn btn-outline-primary btn-sm mt-3 align-self-start">My chats</Link>
              </section>

              <section className="card border-0 shadow-sm p-4 bg-dark text-white rounded-4">
                <h2 className="h5 fw-bold mb-2">Need Guidance?</h2>
                <p className="small text-white-50 mb-3">
                  {isBuyer
                    ? "Review a property before contacting the owner, then track the offer in your chats."
                    : "Review offers, respond to renter chats, and confirm the next steps."}
                </p>
                <Link to={isBuyer ? "/properties" : "/messages"} className="text-white small fw-semibold text-decoration-none d-flex align-items-center gap-1">
                  {isBuyer ? "Browse properties" : "Open My chats"} <i className="bi bi-arrow-right" />
                </Link>
              </section>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};

export default Dashboard;
