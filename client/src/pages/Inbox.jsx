import { useState } from "react";
import { Link } from "react-router-dom";
import { getConversations, getMyOrders } from "../services/propertyApi";
import { SkeletonRows } from "../components/LoadingStates";
import { ThreadRow, DealRow, nameOf } from "./Threads";
import { useFeed } from "./useFeed";

const Inbox = () => {
  const chats = useFeed(getConversations, 3000);
  const deals = useFeed(getMyOrders, 20000);
  const [filter, setFilter] = useState("All chats");
  const [query, setQuery] = useState("");
  const showingDeals = filter === "Deals";
  const { data, error } = showingDeals ? deals : chats;
  const threads = chats.data?.conversations || [];
  const unread = threads.filter((thread) => thread.unread);
  const orders = deals.data?.orders || [];
  const source = showingDeals ? orders : filter === "Unread" ? unread : threads;
  const items = source.filter((item) => [item.propertyTitle, nameOf(item.participant), item.lastMessage]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  return <main className="lr-space">
    <div className="lr-inbox">
      <header className="lr-heading">
        <div><span className="lr-kicker">Your inbox</span><h1>Messages</h1></div>
        <Link className="lr-action" to="/notifications"><i className="bi bi-bell" /> Alerts</Link>
      </header>
      <section className="lr-panel">
        <div className="inbox-controls">
          <label className="lr-search">
            <i className="bi bi-search" />
            <input type="search" aria-label="Search conversations" placeholder="Search chats and properties" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="lr-filters">
            {["All chats", "Unread", "Deals"].map((label) =>
              <button key={label} type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}>
                {label}{label === "Unread" && unread.length > 0 && <span className="lr-unread">{unread.length}</span>}
              </button>)}
          </div>
        </div>
        {error && <p role="alert" className="p-3">{error}</p>}
        {!data && !error ? <div className="p-4"><SkeletonRows count={4} /></div> : items.length
          ? items.map((item) => showingDeals
            ? <DealRow order={item} key={item.id} />
            : <ThreadRow item={item} key={item.propertyId + item.participant._id} />)
          : !error && <div className="lr-empty">
            <i className={"bi " + (showingDeals ? "bi-house-check" : "bi-chat-square-heart")} />
            <h2>{query.trim() ? "No matches" : showingDeals ? "No accepted deals yet" : filter === "Unread" ? "You’re all caught up" : "No conversations yet"}</h2>
            {query.trim() ? <button className="lr-action" onClick={() => setQuery("")}>Clear search</button>
              : showingDeals ? <p>Accepted and confirmed offers appear here.</p> : <Link to="/properties">Browse properties</Link>}
          </div>}
      </section>
    </div>
  </main>;
};

export default Inbox;
