import { useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuth } from "../../context/AuthContext";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import OtpCodeEntry from "./OtpCodeEntry";
import PasswordFields from "./PasswordFields";
import { isValidIndianPhoneDigits, normalizeIndianPhoneDigits } from "../../utils/phone";
import {
  changePassword,
  logoutAllSessions,
  resendWhatsAppOtp,
  startPhoneChange,
  verifyWhatsAppOtp,
} from "../../services/authApi";

const maskPhone = (value = "") => {
  const digits = String(value).replace(/\D/g, "");
  const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  return local.length >= 4 ? `+91 ******${local.slice(-4)}` : "No verified number";
};

const PhoneSecuritySettings = () => {
  const { user, signIn, signOut } = useAuth();
  const navigate = useNavigate();
  const [activePanel, setActivePanel] = useState("");
  const [phoneStep, setPhoneStep] = useState("reauth");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [googleCredential, setGoogleCredential] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [signingOutEverywhere, setSigningOutEverywhere] = useState(false);

  const closePanel = () => {
    setActivePanel("");
    setPhoneStep("reauth");
    setPhone("");
    setPassword("");
    setGoogleCredential("");
    setChallengeToken("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
  };

  const requestPhoneChange = async () => {
    if (!isValidIndianPhoneDigits(phone)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const response = await startPhoneChange(`+91${phone}`, {
        ...(password ? { password } : {}),
        ...(googleCredential ? { googleCredential } : {}),
      });
      setChallengeToken(response.challengeToken);
      setPhoneStep("otp");
      toast.success("A WhatsApp code was sent to your new number.");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Could not start mobile number change.");
    } finally {
      setLoading(false);
    }
  };

  const verifyPhone = async (otp) => {
    try {
      setLoading(true);
      setError("");
      const response = await verifyWhatsAppOtp(challengeToken, otp, "phone_change");
      signIn(response.user, response.token);
      closePanel();
      toast.success(response.message);
    } catch (verifyError) {
      setError(verifyError.response?.data?.message || "Could not verify this mobile number.");
    } finally {
      setLoading(false);
    }
  };

  const resendPhone = async () => {
    try {
      setError("");
      await resendWhatsAppOtp(challengeToken, "phone_change");
      return true;
    } catch (resendError) {
      setError(resendError.response?.data?.message || "Could not resend the WhatsApp code.");
      return false;
    }
  };

  const savePassword = async (event) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const response = await changePassword({
        ...(user?.hasPassword ? { currentPassword: password } : {}),
        password: newPassword,
        confirmPassword,
        ...(googleCredential ? { googleCredential } : {}),
      });
      signIn(response.user, response.token);
      closePanel();
      toast.success(response.message);
    } catch (saveError) {
      setError(saveError.response?.data?.message || "Could not update your password.");
    } finally {
      setLoading(false);
    }
  };

  const signOutAll = async () => {
    if (!window.confirm("Sign out of all devices, including this one?")) return;
    try {
      setSigningOutEverywhere(true);
      await logoutAllSessions();
      await signOut();
      navigate("/login", { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Could not sign out other sessions.");
    } finally {
      setSigningOutEverywhere(false);
    }
  };

  return (
    <section className="phone-security-settings" aria-labelledby="phone-security-title">
      <div className="phone-security-summary">
        <div>
          <h3 id="phone-security-title">Mobile number</h3>
          <p>{maskPhone(user?.phone)} {user?.isPhoneVerified && <span className="verified-phone-badge"><i className="bi bi-patch-check-fill" /> Verified</span>}</p>
        </div>
        {!user?.isPhoneVerified && <button type="button" className="auth-link-button" onClick={() => navigate("/complete-profile", { state: { fromProfile: true } })}>Verify Mobile Number</button>}
      </div>

      <div className="phone-security-actions" aria-label="Account security options">
        <button type="button" onClick={() => { setActivePanel("phone"); setError(""); }} disabled={!user?.isPhoneVerified}>Change Mobile Number</button>
        <button type="button" onClick={() => { setActivePanel("password"); setError(""); }}>
          {user?.hasPassword ? "Change Password" : "Create Password"}
        </button>
        <button type="button" className="is-danger" onClick={signOutAll} disabled={signingOutEverywhere}>
          {signingOutEverywhere ? "Signing out…" : "Sign Out of All Devices"}
        </button>
      </div>

      {activePanel && <div className="security-modal-backdrop" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) closePanel();
      }}>
        <section className="security-modal" role="dialog" aria-modal="true" aria-labelledby="security-modal-title">
          <button type="button" className="security-modal-close" onClick={closePanel} disabled={loading} aria-label="Close security dialog"><i className="bi bi-x-lg" /></button>
          {activePanel === "phone" && <>
            <p className="eyebrow">Account security</p>
            <h2 id="security-modal-title">{phoneStep === "otp" ? "Verify new number" : "Change mobile number"}</h2>
            {phoneStep === "reauth" && <>
              <p className="security-modal-copy">Confirm your identity before changing the verified number.</p>
              {user?.hasPassword
                ? <form className="signup-form" onSubmit={(event) => { event.preventDefault(); if (password) setPhoneStep("number"); else setError("Enter your current password."); }}>
                    <label className="auth-label" htmlFor="reauth-password">Current password</label>
                    <input id="reauth-password" className="form-control auth-input security-plain-input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                    {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
                    <button type="submit" className="signup-btn">Continue</button>
                  </form>
                : user?.canReauthenticateWithGoogle
                  ? <div className="phone-google-reauth">
                      <GoogleSignInButton disabled={loading} onCredential={(credential, message) => {
                        if (message) setError(message);
                        else if (credential) { setGoogleCredential(credential); setPhoneStep("number"); setError(""); }
                      }} />
                      {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
                    </div>
                  : <p className="whatsapp-auth-error" role="alert">This account has no supported reauthentication method.</p>}
            </>}
            {phoneStep === "number" && <form className="signup-form" onSubmit={(event) => { event.preventDefault(); requestPhoneChange(); }}>
              <p className="security-modal-copy">Your current number remains verified until the new number is confirmed.</p>
              <label className="auth-label" htmlFor="new-mobile-number">New mobile number</label>
              <div className="auth-phone-field"><span>+91</span>
                <input id="new-mobile-number" type="tel" inputMode="numeric" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(normalizeIndianPhoneDigits(event.target.value))} placeholder="10-digit mobile number" required />
              </div>
              {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
              <div className="security-modal-buttons">
                <button type="button" className="btn btn-outline-secondary" onClick={() => setPhoneStep("reauth")} disabled={loading}>Back</button>
                <button type="submit" className="signup-btn" disabled={loading}>{loading ? "Sending code…" : "Send OTP"}</button>
              </div>
            </form>}
            {phoneStep === "otp" && <>
              <p className="security-modal-copy">Enter the code sent to <strong>+91 {phone}</strong>.</p>
              <OtpCodeEntry purpose="phone_change" challengeToken={challengeToken} loading={loading} errorMessage={error} onVerify={verifyPhone} onResend={resendPhone} />
              <button type="button" className="auth-link-button mt-2" onClick={() => setPhoneStep("number")} disabled={loading}>Edit mobile number</button>
            </>}
          </>}

          {activePanel === "password" && <>
            <p className="eyebrow">Account security</p>
            <h2 id="security-modal-title">{user?.hasPassword ? "Change password" : "Create password"}</h2>
            {user?.hasPassword
              ? <form className="signup-form" onSubmit={savePassword}>
                  <label className="auth-label" htmlFor="current-password">Current password</label>
                  <input id="current-password" className="form-control auth-input security-plain-input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                  <PasswordFields password={newPassword} confirmPassword={confirmPassword} setPassword={setNewPassword} setConfirmPassword={setConfirmPassword} passwordLabel="New password" confirmLabel="Confirm new password" />
                  {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
                  <div className="security-modal-buttons">
                    <button type="button" className="btn btn-outline-secondary" onClick={closePanel} disabled={loading}>Cancel</button>
                    <button type="submit" className="signup-btn" disabled={loading || newPassword.length < 8 || newPassword !== confirmPassword}>{loading ? "Updating…" : "Update Password"}</button>
                  </div>
                </form>
              : user?.canReauthenticateWithGoogle && !googleCredential
                ? <div className="signup-form">
                    <p className="security-modal-copy">Reauthenticate with Google before creating a password.</p>
                    <GoogleSignInButton disabled={loading} onCredential={(credential, message) => {
                      if (message) setError(message);
                      else if (credential) { setGoogleCredential(credential); setError(""); }
                    }} />
                    {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
                    <button type="button" className="btn btn-outline-secondary" onClick={closePanel}>Cancel</button>
                  </div>
                : <form className="signup-form" onSubmit={savePassword}>
                    {!user?.hasPassword && <p className="security-modal-copy">Google identity confirmed. Create a password for future email sign-ins.</p>}
                    <PasswordFields password={newPassword} confirmPassword={confirmPassword} setPassword={setNewPassword} setConfirmPassword={setConfirmPassword} />
                    {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
                    <div className="security-modal-buttons">
                      <button type="button" className="btn btn-outline-secondary" onClick={closePanel} disabled={loading}>Cancel</button>
                      <button type="submit" className="signup-btn" disabled={loading || newPassword.length < 8 || newPassword !== confirmPassword}>{loading ? "Saving…" : "Create Password"}</button>
                    </div>
                  </form>}
          </>}
        </section>
      </div>}
    </section>
  );
};

export default PhoneSecuritySettings;
