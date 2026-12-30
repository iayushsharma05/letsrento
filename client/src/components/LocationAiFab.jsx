import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./LocationAiFab.css";

const HIDDEN_PREFIXES = [
  "/buyer/location-intelligence",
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
  const role = user.role === "admin" ? "admin" : (user.activeRole || user.role);
  if (!["tenant", "buyer"].includes(role)) return null;
  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null;

  return (
    <Link
      to="/buyer/location-intelligence"
      className="lr-ai-fab"
      aria-label="Open AI Location Match to find your best PG"
    >
      <span className="lr-ai-fab__halo" aria-hidden="true" />
      <span className="lr-ai-fab__icon" aria-hidden="true">
        <i className="bi bi-stars" />
      </span>
      <span className="lr-ai-fab__label">
        <strong>Location AI</strong>
        <small>Find best PG</small>
      </span>
    </Link>
  );
}
