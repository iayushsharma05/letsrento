const AccountStatus = ({ user }) => {
  const verified = user?.accountVerified === true;
  return (
    <span className={`account-status ${verified ? "is-verified" : "is-unverified"}`}
      title={verified ? "Email confirmed and profile complete" : "A confirmed email and complete profile are required"}>
      <i className={`bi ${verified ? "bi-patch-check-fill" : "bi-shield-exclamation"}`} aria-hidden="true" />
      {verified ? "Verified account" : "Unverified account"}
    </span>
  );
};

export default AccountStatus;
