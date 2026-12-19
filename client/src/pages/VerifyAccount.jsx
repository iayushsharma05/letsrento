import { useState } from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { sendVerificationOtp, verifyAuthOtp } from "../services/authApi";
import { useAuth } from "../context/AuthContext";

const VerifyAccount = () => {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const verificationToken = sessionStorage.getItem("letsrento_verification_token");
  const knownMobile = sessionStorage.getItem("letsrento_verification_mobile") || "";
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const sendCode = async (event) => {
    event.preventDefault();
    if (!verificationToken) {
      toast.error("Your sign-in verification expired. Please sign in again.");
      navigate("/login", { replace: true });
      return;
    }
    try {
      setLoading(true);
      const response = await sendVerificationOtp(verificationToken, mobile || undefined);
      setSent(true);
      toast.success(response.message);
      if (response.developmentOtp) toast(`Development OTP: ${response.developmentOtp}`, { icon: "🔐" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not send verification code");
    } finally {
      setLoading(false);
    }
  };

  const verify = async (event) => {
    event.preventDefault();
    try {
      setLoading(true);
      const response = await verifyAuthOtp(verificationToken, otp);
      sessionStorage.removeItem("letsrento_verification_token");
      sessionStorage.removeItem("letsrento_verification_mobile");
      signIn(response.user, response.token);
      toast.success(response.message);
      const postAuthRedirect = sessionStorage.getItem("letsrento_post_auth_redirect");
      if (response.needsProfile) {
        navigate("/complete-profile", { replace: true });
      } else {
        sessionStorage.removeItem("letsrento_post_auth_redirect");
        navigate(postAuthRedirect || response.redirectTo || "/choose-role", { replace: true });
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not verify your account");
    } finally {
      setLoading(false);
    }
  };

  if (!verificationToken) {
    return <main className="auth-page"><section className="login-card"><h1>Verification session expired</h1><p>Please sign in again to continue.</p><button className="signup-btn" onClick={() => navigate("/login", { replace: true })}>Return to login</button></section></main>;
  }

  return <main className="auth-page"><section className="login-card" aria-labelledby="verify-heading">
    <div className="signup-card__icon"><i className="bi bi-shield-lock" /></div>
    <p className="eyebrow">Account security</p>
    <h1 id="verify-heading">Verify your mobile number</h1>
    <p>Verify with a one-time WhatsApp code to activate your account and unlock property actions.</p>
    {!sent ? <form className="signup-form" onSubmit={sendCode}>
      {knownMobile ? <p className="form-text">We’ll send a code to your account’s verified mobile: <strong>{knownMobile}</strong></p> : <div className="form-field"><label className="auth-label" htmlFor="mobile">Indian mobile number</label><input id="mobile" className="form-control auth-input" type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" value={mobile} onChange={(event) => setMobile(event.target.value)} required /></div>}
      <button className="signup-btn" type="submit" disabled={loading}>{loading ? "Sending code..." : <>Send WhatsApp code <i className="bi bi-arrow-right" /></>}</button>
    </form> : <form className="signup-form" onSubmit={verify}>
      <div className="form-field"><label className="auth-label" htmlFor="otp">6-digit verification code</label><input id="otp" className="form-control auth-input" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} required /></div>
      <button className="signup-btn" type="submit" disabled={loading || otp.length !== 6}>{loading ? "Verifying..." : <>Verify account <i className="bi bi-arrow-right" /></>}</button>
      <button className="auth-link-button" type="button" disabled={loading} onClick={() => setSent(false)}>Use a different number or resend</button>
    </form>}
  </section></main>;
};

export default VerifyAccount;
