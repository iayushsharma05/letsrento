import { useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuth } from "../context/AuthContext";
import { toggleSavedProperty } from "../services/propertyApi";
import { emitSavedUpdate, useSavedProperties } from "../hooks/useSavedProperties";

export default function LikeButton({ propertyId, ownerId, className = "", showLabel = false, onToggle }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { savedIds, isTenant } = useSavedProperties();
  const [busy, setBusy] = useState(false);
  const [popKey, setPopKey] = useState(0);

  const id = String(propertyId || "");
  const isOwnProperty = Boolean(user?.id && ownerId && String(ownerId) === String(user.id));
  if (isOwnProperty) return null;
  // Hide for owners/admins browsing unless they switch to tenant mode (guests can click to log in).
  if (user && !isTenant) return null;

  const liked = savedIds.has(id);

  const handleClick = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!user) {
      navigate(`/login?redirect=/properties/${id}`);
      return;
    }
    if (busy) return;
    try {
      setBusy(true);
      const res = await toggleSavedProperty(id);
      emitSavedUpdate(id, res.liked);
      if (res.liked) setPopKey((k) => k + 1);
      onToggle?.(res.liked, res.savedCount);
      toast.success(res.message || (res.liked ? "Saved to Liked list." : "Removed from Liked list."));
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update Liked list.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      key={popKey}
      type="button"
      className={`lr-like-btn ${liked ? "is-liked" : ""} ${popKey ? "is-pop" : ""} ${showLabel ? "has-label" : ""} ${className}`}
      onClick={handleClick}
      disabled={busy}
      aria-pressed={liked}
      aria-label={liked ? "Remove from liked properties" : "Save to liked properties"}
      title={liked ? "Remove from liked" : "Save to liked"}
    >
      <i className={`bi ${liked ? "bi-heart-fill" : "bi-heart"}`} aria-hidden="true" />
      {showLabel && <span>{liked ? "Liked" : "Save"}</span>}
    </button>
  );
}
