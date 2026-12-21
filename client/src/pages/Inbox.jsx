import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getConversations, getMyOrders } from "../services/propertyApi";
import { SkeletonRows } from "../components/LoadingStates";

const Inbox = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([getConversations(), getMyOrders()])
      .then(([conversationResult, orderResult]) => {
        if (active) setData({
          conversations: conversationResult.conversations || [],
          orders: orderResult.orders || [],
        });
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || "Could not load your chats and accepted orders.");
      });
    return () => { active = false; };
  }, []);

  if (!data && !error) {
    return (
      <main className="dashboard-page">
        <div className="container py-5">
          <p className="eyebrow">Your conversations</p>
          <h1>My chats</h1>
          <h2 className="h5 mt-4">Chats</h2>
          <SkeletonRows count={3} />
          <h2 className="h5 mt-4">Accepted orders</h2>
          <SkeletonRows count={2} />
        </div>
      </main>
    );
  }

  return (
    <main className="dashboard-page">
      <div className="container py-5">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div>
            <p className="eyebrow">Your conversations and deals</p>
            <h1>My chats</h1>
          </div>
          <Link className="btn btn-outline-primary" to="/notifications"><i className="bi bi-bell me-1" /> Recent activity</Link>
        </div>

        {error && <div className="alert alert-warning mt-3">{error}</div>}

        <section className="inbox-section">
          <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
            <div>
              <h2 className="h4 fw-bold mb-1">Chats</h2>
              <p className="text-secondary small mb-0">Your conversations with renters and property owners.</p>
            </div>
            <span className="badge text-bg-light border">{data?.conversations.length || 0}</span>
          </div>
          <div className="inbox-list">
            {data?.conversations.length ? data.conversations.map((item) => {
              const { propertyId, participant, propertyTitle, lastMessage } = item;
              const uniqueKey = `${propertyId}-${participant._id}`;
              return (
                <Link
                  className="inbox-item"
                  key={uniqueKey}
                  to="/messages/chat"
                  state={{ propertyId, participant: participant._id }}
                >
                  <span className="inbox-avatar">{participant.firstName?.[0] || ""}</span>
                  <span>
                    <strong>{propertyTitle}</strong>
                    <small>{participant.firstName} {participant.lastName} · {lastMessage}</small>
                  </span>
                  <i className="bi bi-chevron-right" />
                </Link>
              );
            }) : (
              <div className="dashboard-empty inbox-empty">
                <i className="bi bi-chat-square" />
                <h3>No chats yet</h3>
                <p>Start a conversation from a property listing or open an accepted offer below.</p>
                <Link className="btn btn-primary" to="/properties">Browse properties</Link>
              </div>
            )}
          </div>
        </section>

        <section className="inbox-section accepted-orders-section">
          <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
            <div>
              <h2 className="h4 fw-bold mb-1">Accepted orders</h2>
              <p className="text-secondary small mb-0">Offers accepted by the owner and deals confirmed by both sides.</p>
            </div>
            <span className="badge text-bg-success">{data?.orders.length || 0}</span>
          </div>
          <div className="inbox-list">
            {data?.orders.length ? data.orders.map((order) => (
              <Link
                className="inbox-item accepted-order"
                key={order.id}
                to="/messages/chat"
                state={{ propertyId: order.propertyId, participant: order.participant?._id || "" }}
              >
                <span className={`inbox-avatar ${order.status === "confirmed" ? "inbox-avatar-confirmed" : "inbox-avatar-accepted"}`}>
                  <i className={`bi ${order.status === "confirmed" ? "bi-check-lg" : "bi-hourglass-split"}`} />
                </span>
                <span>
                  <strong>{order.propertyTitle}</strong>
                  <small>{order.participant?.firstName} {order.participant?.lastName} · ₹{Number(order.offerAmount).toLocaleString("en-IN")} / month</small>
                  <span className={`order-status ${order.status === "confirmed" ? "order-status-confirmed" : "order-status-accepted"}`}>
                    {order.status === "confirmed" ? "Deal confirmed" : order.isOwner ? "Accepted · waiting for renter" : "Accepted · your confirmation needed"}
                  </span>
                </span>
                <i className="bi bi-chevron-right" />
              </Link>
            )) : (
              <div className="dashboard-empty inbox-empty">
                <i className="bi bi-clipboard-check" />
                <h3>No accepted orders yet</h3>
                <p>When an owner accepts an offer, it will appear here separately from your chats.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
};

export default Inbox;
