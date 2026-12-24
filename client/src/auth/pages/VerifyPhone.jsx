import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import BrandLogo from "../../components/BrandLogo";
import OtpCodeEntry from "../components/OtpCodeEntry";
import { useAuth } from "../../context/AuthContext";
import { resendWhatsAppOtp, sendPhoneOtp, verifyWhatsAppOtp } from "../../services/authApi";

const localNumber = (value = "") => {
  const digits = String(value).replace(/\D/g, "");
  return (digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits).slice(0, 10);
};

const VerifyPhone = () => {
  const { phoneVerification, googleRegistration, beginPhoneVerification, signIn } = useAuth();
  const navigate = useNavigate();
  const [phone, setPhone] = useState(() => localNumber(phoneVerification?.user?.phone));
  const [challengeToken, setChallengeToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const verificationPurpose = phoneVerification?.user?.canReauthenticateWithGoogle
    ? "google_phone_verification"
    : "account_verification";

  if (!phoneVerification?.token && !googleRegistration?.token) return <Navigate to="/login" replace />;

  const requestCode = async () => {
    if (phone.length !== 10) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return false;
    }
    try {
      setLoading(true);
      setError("");
      const response = googleRegistration
        ? await sendPhoneOtp(`+91${phone}`, "google_registration", {
          registrationChallengeToken: googleRegistration.token,
        })
        : await sendPhoneOtp(`+91${phone}`, verificationPurpose, {
          verificationToken: phoneVerification.token,
        });
      setChallengeToken(response.challengeToken);
      return true;
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Could not send a WhatsApp code.");
      return false;
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (otp) => {
    try {
      setLoading(true);
      setError("");
      const response = googleRegistration
        ? await verifyWhatsAppOtp(challengeToken, otp, "google_registration")
        : await verifyWhatsAppOtp(challengeToken, otp, verificationPurpose, phoneVerification.token);
      signIn(response.user, response.token);
      navigate(response.redirectTo || "/buyer", { replace: true });
    } catch (verifyError) {
      setError(verifyError.response?.data?.message || "Could not verify this mobile number.");
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    try {
      setError("");
      await resendWhatsAppOtp(
        challengeToken,
        googleRegistration ? "google_registration" : verificationPurpose,
        phoneVerification?.token
      );
      return true;
    } catch (resendError) {
      if (resendError.response?.status === 400) {
        return requestCode();
      }
      setError(resendError.response?.data?.message || "Could not resend the WhatsApp code.");
      return false;
    }
  };

  return (
    <main className="auth-page">
      <section className="login-card phone-verification-card" aria-labelledby="phone-verification-title">
        <Link className="auth-brand" to="/"><BrandLogo /></Link>
        <div className="login-heading">
          <p className="eyebrow">{googleRegistration ? "Finish Google sign-up" : "Secure your account"}</p>
          {googleRegistration?.user?.profilePicture && <img className="google-registration-avatar" src={googleRegistration.user.profilePicture} alt="" />}
          <h1 id="phone-verification-title">Verify your mobile number</h1>
          <p>{googleRegistration
            ? `Welcome${googleRegistration.user?.firstName ? `, ${googleRegistration.user.firstName}` : ""}${googleRegistration.user?.email ? ` (${googleRegistration.user.email})` : ""}. Verify a number to finish creating your account.`
            : "Complete mobile verification to continue to LetsRento."}</p>
        </div>
        {!challengeToken ? (
          <form className="signup-form" onSubmit={(event) => { event.preventDefault(); requestCode(); }}>
            <label className="auth-label" htmlFor="verification-phone">Indian mobile number</label>
            <div className="whatsapp-phone-input">
              <span>+91</span>
              <input
                id="verification-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={10}
                value={phone}
                onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="10-digit mobile number"
                aria-describedby={error ? "phone-verification-error" : undefined}
              />
            </div>
            {error && <p id="phone-verification-error" className="whatsapp-auth-error" role="alert">{error}</p>}
            <button type="submit" className="signup-btn" disabled={loading}>
              {loading ? <><span className="spinner-border spinner-border-sm me-2" />Sending code…</> : <>Send WhatsApp code <i className="bi bi-arrow-right" /></>}
            </button>
            <button type="button" className="auth-link-button" onClick={() => {
              beginPhoneVerification(null, null);
              navigate("/login", { replace: true });
            }}>Sign in again</button>
          </form>
        ) : (
          <>
            <p className="whatsapp-auth-copy">Enter the six-digit code sent to <strong>+91 {phone}</strong>.</p>
            <OtpCodeEntry
              purpose="account_verification"
              challengeToken={challengeToken}
              loading={loading}
              errorMessage={error}
              onVerify={verifyCode}
              onResend={resendCode}
            />
            <button type="button" className="whatsapp-auth-change" onClick={() => { setChallengeToken(""); setError(""); }}>
              Change mobile number
            </button>
          </>
        )}
      </section>
    </main>
  );
};

export default VerifyPhone;
