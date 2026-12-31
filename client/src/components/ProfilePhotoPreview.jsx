import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

const deriveInitials = (text = "") => {
  const cleaned = String(text || "").replace(/'s$/i, "").trim();
  if (!cleaned) return "";
  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
};

const ProfilePhotoPreview = ({ src, alt, className = "", fallbackInitials = "" }) => {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const initials = (fallbackInitials || deriveInitials(alt) || "LR").toUpperCase();

  if (!src || failed) {
    return (
      <span
        className={`profile-initials-avatar ${className}`}
        aria-label={alt ? `${alt} initials` : "User initials"}
      >
        {initials}
      </span>
    );
  }

  return <>
    <button
      type="button"
      className={`profile-photo-preview-trigger ${className}`}
      onClick={() => setOpen(true)}
      aria-label={`Open ${alt || "profile"} picture`}
    >
      <img src={src} alt="" onError={() => setFailed(true)} />
    </button>
    {open && createPortal(
      <div className="profile-photo-preview" role="dialog" aria-modal="true" aria-label={alt || "Profile picture"} onClick={() => setOpen(false)}>
        <button type="button" className="profile-photo-preview-close" onClick={() => setOpen(false)} aria-label="Close profile picture">
          <i className="bi bi-x-lg" />
        </button>
        <img
          src={src}
          alt={alt || "Profile picture"}
          onClick={(event) => event.stopPropagation()}
          onError={() => {
            setFailed(true);
            setOpen(false);
          }}
        />
      </div>,
      document.body
    )}
  </>;
};

export default ProfilePhotoPreview;
