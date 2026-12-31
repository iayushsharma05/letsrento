import { useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuth } from "../context/AuthContext";
import {
  deleteMyPropertyRating,
  getPropertyRatings,
  savePropertyRating,
} from "../services/propertyApi";
import { BusyLabel } from "./LoadingStates";
import VerifiedBadge from "./VerifiedBadge";
import "./HomeRating.css";

const RATING_LABELS = {
  1: { label: "Needs love", emoji: "🏚️" },
  2: { label: "Okay stay", emoji: "🏠" },
  3: { label: "Good place", emoji: "🏡" },
  4: { label: "Really nice", emoji: "✨" },
  5: { label: "Dream home!", emoji: "💚" },
};

// Custom cute cozy home SVG replacing classic stars.
export function CuteHomeIcon({ filled = false, partial = 0, size = 34, className = "" }) {
  const reactId = useId();
  const fillFraction = filled ? 1 : Math.max(0, Math.min(1, partial));
  const clipId = `home-clip-${reactId.replace(/:/g, "")}`;

  return (
    <svg
      className={`cute-home-svg ${fillFraction > 0 ? "is-filled" : ""} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      {fillFraction > 0 && fillFraction < 1 && (
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width={40 * fillFraction} height="40" />
          </clipPath>
        </defs>
      )}
      {/* Base empty outline */}
      <path
        className="cute-home-chimney"
        d="M27.5 8.5h3.2a1.2 1.2 0 0 1 1.2 1.2v6.1l-4.4-3.7V8.5Z"
      />
      <path
        className="cute-home-wall"
        d="M8.5 18.8 20 9.4l11.5 9.4v12.4a4 4 0 0 1-4 4h-15a4 4 0 0 1-4-4V18.8Z"
      />
      <path
        className="cute-home-roof"
        d="M4.8 20.1 18.3 8.4a2.6 2.6 0 0 1 3.4 0l13.5 11.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="cute-home-door"
        d="M16.5 35.2v-7.4a3.5 3.5 0 0 1 7 0v7.4"
      />
      {/* Warm filled layer */}
      {fillFraction > 0 && (
        <g clipPath={fillFraction < 1 ? `url(#${clipId})` : undefined}>
          <path
            className="cute-home-fill-chimney"
            d="M27.5 8.5h3.2a1.2 1.2 0 0 1 1.2 1.2v6.1l-4.4-3.7V8.5Z"
          />
          <path
            className="cute-home-fill-wall"
            d="M8.5 18.8 20 9.4l11.5 9.4v12.4a4 4 0 0 1-4 4h-15a4 4 0 0 1-4-4V18.8Z"
          />
          <path
            className="cute-home-fill-roof"
            d="M4.8 20.1 18.3 8.4a2.6 2.6 0 0 1 3.4 0l13.5 11.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            className="cute-home-fill-door"
            d="M16.8 35.2v-7.2a3.2 3.2 0 0 1 6.4 0v7.2Z"
          />
          <circle className="cute-home-window" cx="14.2" cy="23.2" r="2.1" />
          <circle className="cute-home-window" cx="25.8" cy="23.2" r="2.1" />
          <circle className="cute-home-knob" cx="21.4" cy="30.6" r="0.85" />
        </g>
      )}
    </svg>
  );
}

export function MiniHomeRating({ average = 0, count = 0 }) {
  if (!count) return null;
  return (
    <span className="mini-home-rating" aria-label={`Rated ${average} out of 5 homes from ${count} reviews`}>
      <CuteHomeIcon filled size={15} />
      <strong>{Number(average).toFixed(1)}</strong>
      <small>({count})</small>
    </span>
  );
}

function ReviewAvatar({ name = "Tenant", src }) {
  const [failed, setFailed] = useState(false);
  const initials = String(name || "T")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "T";
  if (!src || failed) {
    return <span className="home-review-avatar home-review-avatar--fallback">{initials}</span>;
  }
  return <img src={src} alt="" className="home-review-avatar" onError={() => setFailed(true)} />;
}

export default function HomeRating({ propertyId, initialAverage = 0, initialCount = 0 }) {
  const { user } = useAuth();
  const [summary, setSummary] = useState({
    average: initialAverage,
    count: initialCount,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  });
  const [reviews, setReviews] = useState([]);
  const [canRate, setCanRate] = useState(false);
  const [requiresConfirmedDeal, setRequiresConfirmedDeal] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [myRating, setMyRating] = useState(null);

  const [selected, setSelected] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [comment, setComment] = useState("");
  const [burstKey, setBurstKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");

  const loadRatings = useCallback(async () => {
    if (!propertyId) return;
    try {
      setLoading(true);
      setError("");
      const data = await getPropertyRatings(propertyId);
      setSummary(data.summary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } });
      setReviews(data.reviews || []);
      setCanRate(Boolean(data.canRate));
      setRequiresConfirmedDeal(Boolean(data.requiresConfirmedDeal));
      setIsOwner(Boolean(data.isOwner));
      setMyRating(data.myRating || null);
      setSelected(data.myRating?.rating || 0);
      setComment(data.myRating?.comment || "");
    } catch (err) {
      setError(err.response?.data?.message || "Could not load ratings.");
    } finally {
      setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => {
    loadRatings();
  }, [loadRatings, user?.id, user?.activeRole]);

  const activeValue = hovered || selected;
  const activeMood = RATING_LABELS[activeValue];

  const handleSelectHome = (value) => {
    setSelected(value);
    setBurstKey((current) => current + 1);
  };

  const handleKeyDown = (event, value) => {
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      handleSelectHome(Math.min(5, value + 1));
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      handleSelectHome(Math.max(1, value - 1));
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!selected) {
      toast.error("Tap a home icon to choose your rating.");
      return;
    }
    try {
      setSaving(true);
      const data = await savePropertyRating(propertyId, selected, comment);
      setSummary(data.summary);
      setReviews(data.reviews || []);
      setMyRating(data.myRating);
      setBurstKey((current) => current + 1);
      toast.success(data.message || "Thanks for rating this home!");
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not save your rating.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      setRemoving(true);
      const data = await deleteMyPropertyRating(propertyId);
      setSummary(data.summary);
      setReviews(data.reviews || []);
      setMyRating(null);
      setSelected(0);
      setComment("");
      toast.success(data.message || "Rating removed.");
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not remove rating.");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section className="property-detail-section home-rating-section" aria-labelledby="home-rating-title">
      <div className="home-rating-header">
        <div>
          <h2 id="home-rating-title">Home ratings</h2>
          <p className="property-section-subtitle mb-0">
            Tenants rate this property from 1 to 5 cozy homes
          </p>
        </div>
        {summary.count > 0 && (
          <div className="home-rating-score-pill">
            <strong>{Number(summary.average).toFixed(1)}</strong>
            <div className="home-rating-summary-icons" aria-label={`${summary.average} out of 5 homes`}>
              {[1, 2, 3, 4, 5].map((index) => (
                <CuteHomeIcon
                  key={index}
                  size={18}
                  filled={summary.average >= index}
                  partial={summary.average > index - 1 && summary.average < index ? summary.average - (index - 1) : 0}
                />
              ))}
            </div>
            <small>{summary.count} {summary.count === 1 ? "rating" : "ratings"}</small>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger mt-3 py-2" role="alert">{error}</div>}

      {!loading && summary.count > 0 && (
        <div className="home-rating-breakdown">
          {[5, 4, 3, 2, 1].map((level) => {
            const count = summary.distribution?.[level] || 0;
            const percent = summary.count ? Math.round((count / summary.count) * 100) : 0;
            return (
              <div className="home-rating-bar-row" key={level}>
                <span className="home-rating-bar-label">
                  {level} <CuteHomeIcon filled size={13} />
                </span>
                <div className="home-rating-bar-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                  <div className="home-rating-bar-fill" style={{ width: `${percent}%` }} />
                </div>
                <small>{count}</small>
              </div>
            );
          })}
        </div>
      )}

      {canRate ? (
        <form className="home-rating-composer" onSubmit={handleSubmit}>
          <div className="home-rating-composer-top">
            <span className="home-rating-prompt">
              {myRating ? "Your rating" : "How cozy is this home?"}
            </span>
            {activeMood && (
              <span className="home-rating-mood" key={`mood-${activeValue}`}>
                <span aria-hidden="true">{activeMood.emoji}</span> {activeMood.label}
              </span>
            )}
          </div>

          <div
            className="home-rating-picker"
            role="radiogroup"
            aria-label="Rate this property from 1 to 5 homes"
            onMouseLeave={() => setHovered(0)}
          >
            {[1, 2, 3, 4, 5].map((value) => {
              const isFilled = activeValue >= value;
              const isPop = selected === value && burstKey > 0;
              return (
                <button
                  key={`${value}-${isPop ? burstKey : 0}`}
                  type="button"
                  role="radio"
                  aria-checked={selected === value}
                  aria-label={`Rate ${value} ${value === 1 ? "home" : "homes"} — ${RATING_LABELS[value].label}`}
                  className={`home-rating-btn ${isFilled ? "is-active" : ""} ${hovered >= value && hovered > 0 ? "is-hovered" : ""} ${isPop ? "is-pop" : ""}`}
                  style={{ "--home-delay": `${(value - 1) * 40}ms` }}
                  onMouseEnter={() => setHovered(value)}
                  onFocus={() => setHovered(value)}
                  onBlur={() => setHovered(0)}
                  onClick={() => handleSelectHome(value)}
                  onKeyDown={(event) => handleKeyDown(event, value)}
                >
                  <CuteHomeIcon filled={isFilled} size={42} />
                  <span className="home-rating-sparkles" aria-hidden="true">
                    <i /><i /><i /><i />
                  </span>
                </button>
              );
            })}
          </div>

          <label className="home-rating-comment-label" htmlFor={`rating-comment-${propertyId}`}>
            Share a quick note <small>(optional · {comment.length}/400)</small>
            <textarea
              id={`rating-comment-${propertyId}`}
              className="form-control"
              rows={2}
              maxLength={400}
              placeholder="Clean rooms, friendly owner, peaceful street…"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </label>

          <div className="home-rating-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !selected}>
              <BusyLabel busy={saving} label="Saving…">
                <i className="bi bi-heart-fill me-1" />
                {myRating ? "Update rating" : "Submit rating"}
              </BusyLabel>
            </button>
            {myRating && (
              <button
                type="button"
                className="btn btn-outline-danger btn-sm"
                disabled={removing}
                onClick={handleDelete}
              >
                <BusyLabel busy={removing} label="Removing…">Remove</BusyLabel>
              </button>
            )}
          </div>
        </form>
      ) : !user ? (
        <div className="home-rating-callout">
          <CuteHomeIcon filled size={24} />
          <span>Want to rate this place?</span>
          <Link className="btn btn-outline-primary btn-sm" to={`/login?redirect=/properties/${propertyId}`}>
            Log in to rate
          </Link>
        </div>
      ) : isOwner ? (
        <p className="home-rating-note mb-0">
          <i className="bi bi-info-circle me-1" /> Only tenants with a confirmed deal can rate your listing here.
        </p>
      ) : requiresConfirmedDeal ? (
        <div className="home-rating-callout">
          <CuteHomeIcon filled size={24} />
          <span>Only tenants with a <strong>confirmed deal</strong> for this property can leave a rating.</span>
        </div>
      ) : null}

      {!loading && reviews.length === 0 && !canRate && (
        <p className="home-rating-empty mb-0 mt-3">No tenant ratings yet — be the first to share how cozy this home is!</p>
      )}

      {!loading && reviews.length > 0 && (
        <div className="home-rating-reviews">
          <h3 className="h6 mb-2">Recent tenant reviews</h3>
          {reviews.map((review) => (
            <article className="home-review-card" key={review.id}>
              <div className="home-review-top">
                <div className="home-review-author">
                  <ReviewAvatar name={review.author.name} src={review.author.profilePicture} />
                  <div>
                    <strong>
                      {review.author.name} {review.author.isPhoneVerified && <VerifiedBadge />}
                    </strong>
                    <small>{new Date(review.updatedAt || review.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</small>
                  </div>
                </div>
                <div className="home-review-icons" aria-label={`${review.rating} out of 5 homes`}>
                  {[1, 2, 3, 4, 5].map((index) => (
                    <CuteHomeIcon key={index} filled={review.rating >= index} size={17} />
                  ))}
                </div>
              </div>
              {review.comment && <p className="home-review-comment mb-0">{review.comment}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
