import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

const ProfilePhotoPreview = ({ src, alt, className = "" }) => {
  const [open, setOpen] = useState(false);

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

  if (!src) return null;

  return <>
    <button
      type="button"
      className={`profile-photo-preview-trigger ${className}`}
      onClick={() => setOpen(true)}
      aria-label={`Open ${alt || "profile"} picture`}
    >
      <img src={src} alt={alt || ""} />
    </button>
    {open && createPortal(
      <div className="profile-photo-preview" role="dialog" aria-modal="true" aria-label={alt || "Profile picture"} onClick={() => setOpen(false)}>
        <button type="button" className="profile-photo-preview-close" onClick={() => setOpen(false)} aria-label="Close profile picture">
          <i className="bi bi-x-lg" />
        </button>
        <img src={src} alt={alt || "Profile picture"} onClick={(event) => event.stopPropagation()} />
      </div>,
      document.body
    )}
  </>;
};

export default ProfilePhotoPreview;
