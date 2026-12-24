const VerifiedBadge = ({ className = "" }) => (
  <span
    className={`verified-phone-badge ${className}`.trim()}
    title="Mobile number verified"
    aria-label="Mobile number verified"
  >
    <i className="bi bi-patch-check-fill" aria-hidden="true" />
    <span>Verified</span>
  </span>
);

export default VerifiedBadge;
