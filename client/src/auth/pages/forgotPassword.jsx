import BrandLogo from "../../components/BrandLogo";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  requestPasswordOtp,
  resendEmailOtp,
  resetPassword,
  verifyPasswordResetOtp,
} from "../../services/authApi";
import { BusyLabel } from "../../components/LoadingStates";
import "../auth.css";

const ForgotPassword = () => {
  const [stage, setStage] = useState("email");
  const [email, setEmail] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [secondsRemaining, setSecondsRemaining] = useState(60);
  const [loadingAction, setLoadingAction] = useState("");
  const loading = Boolean(loadingAction);
  const navigate = useNavigate();

  useEffect(() => {
    if (stage !== "otp" || secondsRemaining <= 0) return undefined;
    const timer = window.setInterval(() => {
      setSecondsRemaining((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, secondsRemaining]);

  const requestCode = async (event) => {
    event.preventDefault();
    try {
      setLoadingAction("request");
      const result = await requestPasswordOtp(email);
      setChallengeToken(result.challengeToken);
      setStage("otp");
      setSecondsRemaining(result.resendAfterSeconds || 60);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to request a password reset code.");
    } finally {
      setLoadingAction("");
    }
  };

  const resendCode = async () => {
    try {
      setLoadingAction("resend");
      const result = await resendEmailOtp(challengeToken, "password_reset");
      setOtp("");
      setSecondsRemaining(result.resendAfterSeconds || 60);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to resend the code.");
    } finally {
      setLoadingAction("");
    }
  };

  const verifyCode = async (event) => {
    event.preventDefault();
    try {
      setLoadingAction("verify");
      const result = await verifyPasswordResetOtp(challengeToken, otp);
      setResetToken(result.resetToken);
      setStage("password");
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "That code is invalid or has expired.");
    } finally {
      setLoadingAction("");
    }
  };

  const updatePassword = async (event) => {
    event.preventDefault();
    try {
      setLoadingAction("reset");
      const result = await resetPassword({ resetToken, password, confirmPassword });
      localStorage.removeItem("letsrento_token");
      localStorage.removeItem("letsrento_user");
      window.dispatchEvent(new Event("letsrento:session-expired"));
      toast.success(result.message);
      navigate("/login", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to reset your password.");
    } finally {
      setLoadingAction("");
    }
  };

  const changeEmail = () => {
    setChallengeToken("");
    setOtp("");
    setStage("email");
  };

  return (
    <main className="auth-page">
      <section className="login-card">
        <Link className="auth-brand" to="/"><BrandLogo /></Link>
        <div className="login-heading">
          <p className="eyebrow">Account recovery</p>
          <h1>{stage === "password" ? "Set a new password" : stage === "otp" ? "Verify your email" : "Forgot your password?"}</h1>
          <p>
            {stage === "email"
              ? "If an account exists for the email, we will send a six-digit code."
              : `Enter the code sent to ${email}.`}
          </p>
        </div>

        {stage === "email" && (
          <form className="signup-form" onSubmit={requestCode}>
            <div className="form-field">
              <label className="auth-label" htmlFor="resetEmail">Email address</label>
              <div className="input-with-icon">
                <i className="bi bi-envelope" aria-hidden="true" />
                <input
                  id="resetEmail"
                  className="form-control auth-input"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </div>
            </div>
            <button className="signup-btn" disabled={loading}>
              <BusyLabel busy={loadingAction === "request"} label="Sending code…">Send verification code</BusyLabel>
            </button>
          </form>
        )}

        {stage === "otp" && (
          <form className="signup-form" onSubmit={verifyCode}>
            <div className="form-field">
              <label className="auth-label" htmlFor="resetOtp">Six-digit verification code</label>
              <input
                id="resetOtp"
                className="form-control auth-input otp-input"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="[0-9]{6}"
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
              />
            </div>
            <button className="signup-btn" disabled={loading || otp.length !== 6}>
              <BusyLabel busy={loadingAction === "verify"} label="Verifying code…">Verify code</BusyLabel>
            </button>
            {secondsRemaining > 0
              ? <p className="email-otp-resend">Resend code in <strong>00:{String(secondsRemaining).padStart(2, "0")}</strong></p>
              : <button type="button" className="auth-link-button" onClick={resendCode} disabled={loading}><BusyLabel busy={loadingAction === "resend"} label="Resending…">Resend code</BusyLabel></button>}
            <button type="button" className="auth-link-button" onClick={changeEmail} disabled={loading}>Change email address</button>
          </form>
        )}

        {stage === "password" && (
          <form className="signup-form" onSubmit={updatePassword}>
            <div className="form-field">
              <label className="auth-label" htmlFor="newPassword">New password</label>
              <input
                id="newPassword"
                className="form-control auth-input"
                required
                minLength={8}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
              />
            </div>
            <div className="form-field">
              <label className="auth-label" htmlFor="confirmNewPassword">Confirm new password</label>
              <input
                id="confirmNewPassword"
                className="form-control auth-input"
                required
                minLength={8}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Re-enter your new password"
              />
            </div>
            <button className="signup-btn" disabled={loading}>
              <BusyLabel busy={loadingAction === "reset"} label="Updating password…">Update password</BusyLabel>
            </button>
          </form>
        )}
        <p className="login-prompt"><Link to="/login">Back to login</Link></p>
      </section>
    </main>
  );
};

export default ForgotPassword;
