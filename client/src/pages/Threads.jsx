import { Link } from "react-router-dom";
import VerifiedBadge from "../components/VerifiedBadge";
import ProfilePhotoPreview from "../components/ProfilePhotoPreview";

export const nameOf = (person) => [person?.firstName, person?.lastName].filter(Boolean).join(" ") || "LetsRento member";
export const rent = (value) => "₹" + Number(value).toLocaleString("en-IN");
export const moveDate = (value) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const chatPath = (propertyId, participant) => {
  const search = new URLSearchParams({ propertyId });
  if (participant) search.set("participant", participant);
  return {
    pathname: "/messages/chat",
    search: `?${search.toString()}`,
    state: { propertyId, participant: participant || "" },
  };
};
export const timeLabel = (value) => {
  if (!value) return "";
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  today.setDate(today.getDate() - 1);
  return date.toDateString() === today.toDateString() ? "Yesterday" : date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

export function Avatar({ person }) {
  const name = nameOf(person);
  const initials = name.split(" ").filter(Boolean).map((word) => word[0]).slice(0, 2).join("").toUpperCase();
  return person?.profilePicture
    ? <ProfilePhotoPreview className="lr-avatar" alt={name} fallbackInitials={initials} src={person.profilePicture} />
    : <span aria-hidden="true" className={"lr-avatar tone-" + (name.charCodeAt(0) % 4)}>{initials}</span>;
}

export function MessageReceipt({ message }) {
  const status = message.seenAt ? "Seen" : message.deliveredAt ? "Delivered" : "Sent";
  const timestamp = message.seenAt || message.deliveredAt || message.createdAt || message.updatedAt;
  const double = status !== "Sent";
  return (
    <svg className={`lr-receipt${message.seenAt ? " is-seen" : ""}`} role="img" aria-label={status}
      viewBox="0 0 23 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <title>{timestamp ? `${status} · ${new Date(timestamp).toLocaleString()}` : status}</title>
      <path d="M1.5 8.5l4 4 9.5-10" transform={double ? undefined : "translate(4 0)"} />
      {double && <path d="M10 10.5l2 2 9.5-10" />}
    </svg>
  );
}

export function ThreadRow({ item }) {
  return <div className={"lr-row thread-row" + (item.unread ? " has-unread" : "")}>
    <Avatar person={item.participant} />
    <Link className="lr-copy" to={chatPath(item.propertyId, item.participant._id)}>
      <strong>{nameOf(item.participant)} {item.participant.isPhoneVerified && <VerifiedBadge />}</strong>
      <span className="thread-property"><i className="bi bi-house-door" /> {item.propertyTitle}</span>
      <span>{item.sentByMe && <MessageReceipt message={item} />}{item.lastMessage}</span>
    </Link>
    <span className="thread-tail">
      <Link to={chatPath(item.propertyId, item.participant._id)} aria-label={`Open conversation with ${nameOf(item.participant)}`}>
        <time dateTime={item.updatedAt}>{timeLabel(item.updatedAt)}</time>
      </Link>
      {item.unread > 0 && <span className="lr-unread" aria-label={item.unread + " unread"}>{item.unread}</span>}
    </span>
  </div>;
}

export function DealRow({ order }) {
  const status = order.status === "confirmed" ? "Confirmed" : order.status === "pending"
    ? (order.isOwner ? "Review offer" : "Offer sent")
    : order.status === "cancelled" ? "Cancelled"
      : (order.isOwner ? "Awaiting tenant" : "Confirm offer");
  return <Link className="lr-row deal-row" to={chatPath(order.propertyId, order.participant?._id)}>
    {order.image ? <img className="deal-cover" src={order.image} alt="" /> : <span className="deal-cover"><i className="bi bi-houses" /></span>}
    <span className="lr-copy">
      <strong>{order.propertyTitle}</strong>
      <span>
        {nameOf(order.participant)} {order.participant?.isPhoneVerified && <VerifiedBadge />} ·
        {order.sharingType && ` ${({ single: "Single", double: "Double", triple: "Three", quadruple: "Four" })[order.sharingType]} sharing`}
        {order.roomCapacity && ` · ${order.inventoryMode === "shared_slot"
          ? `${order.roomCapacity}-person room`
          : `${order.roomsRequested || 1} ${order.roomCapacity}-person room(s)`}`}
        {order.roomNumber && ` · Room ${order.roomNumber}, bed ${order.bedNumber}`}
        {` · ${rent(order.offerAmount)}/mo`}
      </span>
      {order.confirmedAt && <span>Booked · {moveDate(order.confirmedAt)}</span>}
      {order.cancelledAt && <span>Cancelled · {moveDate(order.cancelledAt)}</span>}
      {order.status === "pending" && order.createdAt && <span>Offer created · {moveDate(order.createdAt)}</span>}
      {order.moveInDate && <span>Move-in · {moveDate(order.moveInDate)}</span>}
    </span>
    <span className={"lr-tag " + order.status}>{status}</span>
  </Link>;
}
