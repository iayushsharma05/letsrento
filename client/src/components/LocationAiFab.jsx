import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./LocationAiFab.css";

const HIDDEN_PREFIXES = [
  "/buyer/location-intelligence",
  "/seller/ai-insights",
  "/messages/chat",
  "/login",
  "/signup",
  "/forgot-password",
  "/choose-role",
  "/complete-profile",
  "/verify-mobile",
  "/admin",
];

export default function LocationAiFab() {
  const { user } = useAuth();
  const { pathname } = useLocation();

  if (!user) return null;
  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null;

  const role = user.role === "admin" ? "admin" : (user.activeRole || user.role);
  const isTenant = ["tenant", "buyer"].includes(role);
  const isOwner = ["owner", "seller"].includes(role);
  if (!isTenant && !isOwner) return null;

  const to = isOwner ? "/seller/ai-insights" : "/buyer/location-intelligence";
  const title = isOwner ? "Owner AI" : "Location AI";
  const subtitle = isOwner ? "Property insights" : "Find best PG";
  const icon = isOwner ? "bi-graph-up-arrow" : "bi-stars";

  return (
    <Link
      to={to}
      className="lr-ai-fab"
      aria-label={isOwner ? "Open Owner AI property insights" : "Open AI Location Match to find your best PG"}
    >
      <span className="lr-ai-fab__halo" aria-hidden="true" />
      <span className="lr-ai-fab__icon" aria-hidden="true">
        <i className={`bi ${icon}`} />
      </span>
      <span className="lr-ai-fab__label">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
    </Link>
  );
}
