import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import "./LoadingStates.css";

export const AppBootloader = () => (
  <main className="app-bootloader" role="status" aria-live="polite" aria-busy="true">
    <div className="app-bootloader__content">
      <span className="app-bootloader__mark" aria-hidden="true">LR</span>
      <strong>LetsRento</strong>
      <span className="app-bootloader__spinner" aria-hidden="true" />
      <span className="visually-hidden">Loading your account…</span>
    </div>
  </main>
);

export const RouteProgress = () => {
  const { key } = useLocation();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    const timer = window.setTimeout(() => setLoading(false), 350);
    return () => window.clearTimeout(timer);
  }, [key]);

  return loading ? (
    <div className="route-progress" role="progressbar" aria-label="Loading page">
      <span />
    </div>
  ) : null;
};

export const BusyLabel = ({ busy, children, label = "Working…" }) => (
  busy ? (
    <span className="busy-label">
      <span className="spinner-border spinner-border-sm" aria-hidden="true" />
      <span>{label}</span>
    </span>
  ) : children
);

export const SkeletonRows = ({ count = 3, className = "" }) => (
  <div className={`loading-skeleton-rows ${className}`.trim()} role="status" aria-busy="true">
    <span className="visually-hidden">Loading content…</span>
    {Array.from({ length: count }, (_, index) => (
      <div className="loading-skeleton-row" key={index} aria-hidden="true">
        <span className="ui-skeleton loading-skeleton-avatar" />
        <span className="loading-skeleton-copy">
          <span className="ui-skeleton loading-skeleton-line loading-skeleton-line--wide" />
          <span className="ui-skeleton loading-skeleton-line loading-skeleton-line--short" />
        </span>
      </div>
    ))}
  </div>
);

export const SkeletonForm = ({ fields = 5 }) => (
  <div className="loading-skeleton-form" role="status" aria-busy="true">
    <span className="visually-hidden">Loading form…</span>
    {Array.from({ length: fields }, (_, index) => (
      <div className="loading-skeleton-field" key={index} aria-hidden="true">
        <span className="ui-skeleton loading-skeleton-line loading-skeleton-line--label" />
        <span className="ui-skeleton loading-skeleton-input" />
      </div>
    ))}
  </div>
);
