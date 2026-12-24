import BrandLogo from "../../components/BrandLogo";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  requestPasswordOtp,
  resendWhatsAppOtp,
  resetPassword,
  verifyPasswordResetOtp,
} from "../../services/authApi";
import { BusyLabel } from "../../components/LoadingStates";
import OtpCodeEntry from "../components/OtpCodeEntry";
import PasswordFields from "../components/PasswordFields";
import { isValidIndianPhoneDigits, normalizeIndianPhoneDigits } from "../../utils/phone";
import "../auth.css";

const ForgotPassword = () => {
  const [stage, setStage] = useState("phone");
  const [phone, setPhone] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  const requestCode = async (event) => {
    event.preventDefault();
    if (!isValidIndianPhoneDigits(phone)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const result = await requestPasswordOtp(`+91${phone}`);
      setChallengeToken(result.challengeToken);
      setStage("otp");
      toast.success(result.message);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to request a password reset code.");
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    try {
      setError("");
      await resendWhatsAppOtp(challengeToken, "forgot_password");
      return true;
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to resend the WhatsApp code.");
      return false;
    }
  };

  const verifyCode = async (otp) => {
    try {
      setLoading(true);
      setError("");
      const result = await verifyPasswordResetOtp(challengeToken, otp);
      setResetToken(result.resetToken);
      setStage("password");
      toast.success(result.message);
    } catch (verifyError) {
      setError(verifyError.response?.data?.message || "That code is invalid or has expired.");
    } finally {
      setLoading(false);
    }
  };

  const updatePassword = async (event) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const result = await resetPassword({ resetToken, password, confirmPassword });
      localStorage.removeItem("letsrento_token");
      localStorage.removeItem("letsrento_user");
      window.dispatchEvent(new Event("letsrento:session-expired"));
      toast.success(result.message);
      navigate("/login", { replace: true });
    } catch (resetError) {
      setError(resetError.response?.data?.message || "Unable to reset your password.");
    } finally {
      setLoading(false);
    }
  };

  const changeNumber = () => {
    setChallengeToken("");
    setResetToken("");
    setError("");
    setStage("phone");
  };

  return (
    <main className="auth-page">
      <section className="login-card" aria-labelledby="reset-heading">
        <Link className="auth-brand" to="/"><BrandLogo /></Link>
        <div className="login-heading">
          <p className="eyebrow">Account recovery</p>
          <h1 id="reset-heading">{stage === "password" ? "Set a new password" : stage === "otp" ? "Verify your mobile" : "Forgot your password?"}</h1>
          <p>{stage === "phone"
            ? "Enter the verified mobile number linked to your account."
            : stage === "otp"
              ? `Enter the WhatsApp code sent to +91 ******${phone.slice(-4)}.`
              : "Your number is verified. Choose a new password."}</p>
        </div>

        {stage === "phone" && <form className="signup-form" onSubmit={requestCode}>
          <div className="form-field">
            <label className="auth-label" htmlFor="resetPhone">Registered mobile number</label>
            <div className="auth-phone-field">
              <span>+91</span>
              <input
                id="resetPhone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                required
                value={phone}
                onChange={(event) => setPhone(normalizeIndianPhoneDigits(event.target.value))}
                placeholder="10-digit mobile number"
              />
            </div>
          </div>
          {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
          <button className="signup-btn" disabled={loading}>
            <BusyLabel busy={loading} label="Sending WhatsApp code…">Send WhatsApp code</BusyLabel>
          </button>
        </form>}

        {stage === "otp" && <>
          <OtpCodeEntry purpose="forgot_password" challengeToken={challengeToken} loading={loading} errorMessage={error} onVerify={verifyCode} onResend={resendCode} />
          <button type="button" className="whatsapp-auth-change mt-3" onClick={changeNumber} disabled={loading}>Change mobile number</button>
        </>}

        {stage === "password" && <form className="signup-form" onSubmit={updatePassword}>
          <PasswordFields
            password={password}
            confirmPassword={confirmPassword}
            setPassword={setPassword}
            setConfirmPassword={setConfirmPassword}
            passwordLabel="New password"
            confirmLabel="Confirm new password"
          />
          {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
          <button className="signup-btn" disabled={loading || password.length < 8 || password !== confirmPassword}>
            <BusyLabel busy={loading} label="Updating password…">Reset password</BusyLabel>
          </button>
        </form>}
        <p className="login-prompt"><Link to="/login">Back to login</Link></p>
      </section>
    </main>
  );
};

export default ForgotPassword;
