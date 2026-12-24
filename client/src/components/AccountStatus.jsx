const AccountStatus = ({ user }) => {
  const phoneVerified = user?.isPhoneVerified === true;
  const accountVerified = user?.accountVerified === true;
  const label = accountVerified ? "Verified account" : phoneVerified ? "Mobile verified" : "Unverified account";
  const title = accountVerified
    ? "Mobile number verified and profile complete"
    : phoneVerified
      ? "Mobile number verified; complete your profile to finish setup"
      : "A verified mobile number and complete profile are required";
  return (
    <span className={`account-status ${phoneVerified ? "is-verified" : "is-unverified"}`} title={title}>
      <i className={`bi ${phoneVerified ? "bi-patch-check-fill" : "bi-shield-exclamation"}`} aria-hidden="true" />
      {label}
    </span>
  );
};

export default AccountStatus;
