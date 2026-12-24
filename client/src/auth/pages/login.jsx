import BrandLogo from "../../components/BrandLogo";
import { useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { googleSignIn, loginUser, resendWhatsAppOtp, sendPhoneOtp, verifyWhatsAppOtp } from "../../services/authApi";
import { useAuth } from "../../context/AuthContext";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import OtpCodeEntry from "../components/OtpCodeEntry";
import { isValidIndianPhoneDigits, normalizeIndianPhoneDigits } from "../../utils/phone";
import "../auth.css";

const Login = () => {
  const { register, handleSubmit, formState: { errors } } = useForm();
  const { signIn, beginPhoneVerification, beginGoogleRegistration } = useAuth();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loginMethod, setLoginMethod] = useState("password");
  const [phoneDigits, setPhoneDigits] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [otpError, setOtpError] = useState("");
  const phoneNumber = isValidIndianPhoneDigits(phoneDigits) ? `+91${phoneDigits}` : "";
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const postAuthRedirect = () => {
    const redirect = searchParams.get("redirect");
    return redirect?.startsWith("/") && !redirect.startsWith("//") ? redirect : null;
  };

  const rememberRedirect = () => {
    const redirect = postAuthRedirect();
    if (redirect) sessionStorage.setItem("letsrento_post_auth_redirect", redirect);
  };

  const switchLoginMethod = (method) => {
    setLoginMethod(method);
    setChallengeToken("");
    setOtpError("");
  };

  const requestPhoneCode = async (event) => {
    event.preventDefault();
    setOtpError("");
    if (!phoneNumber) {
      setOtpError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    try {
      setLoading(true);
      rememberRedirect();
      const response = await sendPhoneOtp(phoneNumber, "mobile_login");
      setChallengeToken(response.challengeToken);
      toast.success("If this number can be used, a WhatsApp code has been sent.");
    } catch (error) {
      setOtpError(error.response?.data?.message || "Could not send a WhatsApp code.");
    } finally {
      setLoading(false);
    }
  };

  const loginWithPassword = async (data) => {
    try {
      setLoading(true);
      rememberRedirect();
      const response = await loginUser(data);
      if (response.verificationRequired) {
        beginPhoneVerification(response.verificationToken, response.user);
        navigate("/verify-mobile", { replace: true });
        return;
      }
      signIn(response.user, response.token);
      toast.success(response.message);
      if (!response.needsProfile) sessionStorage.removeItem("letsrento_post_auth_redirect");
      navigate(response.needsProfile
        ? response.redirectTo
        : postAuthRedirect() || response.redirectTo || (response.user.activeRole === "owner" ? "/seller" : "/buyer"), { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to log in");
    } finally {
      setLoading(false);
    }
  };

  const verifyPhoneCode = async (otp) => {
    try {
      setLoading(true);
      setOtpError("");
      const response = await verifyWhatsAppOtp(challengeToken, otp, "mobile_login");
      signIn(response.user, response.token);
      toast.success(response.message);
      if (!response.needsProfile) sessionStorage.removeItem("letsrento_post_auth_redirect");
      navigate(response.needsProfile
        ? response.redirectTo
        : postAuthRedirect() || response.redirectTo || "/buyer", { replace: true });
    } catch (error) {
      setOtpError(error.response?.data?.message || "Could not verify this code.");
    } finally {
      setLoading(false);
    }
  };

  const resendPhoneCode = async () => {
    try {
      setOtpError("");
      await resendWhatsAppOtp(challengeToken, "mobile_login");
      return true;
    } catch (error) {
      setOtpError(error.response?.data?.message || "Could not resend the WhatsApp code.");
      return false;
    }
  };

  const onGoogleCredential = async (credential, errorMessage) => {
    if (errorMessage) return toast.error(errorMessage);
    if (!credential) return;
    try {
      setLoading(true);
      rememberRedirect();
      const response = await googleSignIn(credential);
      if (response.registrationRequired) {
        beginGoogleRegistration(response.registrationChallengeToken, response.googleUser);
        navigate("/verify-mobile", { replace: true });
        return;
      }
      if (response.verificationRequired) {
        beginPhoneVerification(response.verificationToken, response.user);
        navigate("/verify-mobile", { replace: true });
        return;
      }
      signIn(response.user, response.token);
      toast.success(response.message);
      if (!response.needsProfile) sessionStorage.removeItem("letsrento_post_auth_redirect");
      navigate(response.needsProfile ? response.redirectTo : postAuthRedirect() || response.redirectTo || "/buyer", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return <main className="auth-page">
    <section className="login-card" aria-labelledby="login-heading">
      <Link className="auth-brand" to="/"><BrandLogo /></Link>
      <div className="login-heading"><p className="eyebrow">Welcome back</p><h1 id="login-heading">Log in to your account</h1><p>Choose email and password or use your verified mobile number.</p></div>
      <div className="login-method-switcher" role="group" aria-label="Choose login method">
        <button type="button" aria-pressed={loginMethod === "password"} disabled={loading} onClick={() => switchLoginMethod("password")}>Email and Password</button>
        <button type="button" aria-pressed={loginMethod === "mobile"} disabled={loading} onClick={() => switchLoginMethod("mobile")}>Mobile Number and OTP</button>
      </div>
      {loginMethod === "password" ? (
        <form className="signup-form" onSubmit={handleSubmit(loginWithPassword)} noValidate>
          <div className="form-field"><label className="auth-label" htmlFor="identifier">Email or username</label><div className="input-with-icon"><i className="bi bi-person" /><input id="identifier" type="text" className={`form-control auth-input${errors.identifier ? " is-invalid" : ""}`} placeholder="Email or username" autoComplete="username" {...register("identifier", { required: "Enter your email or username" })} /></div>{errors.identifier && <p className="field-error">{errors.identifier.message}</p>}</div>
          <div className="form-field"><div className="label-row"><label className="auth-label" htmlFor="password">Password</label><Link to="/forgot-password">Forgot password?</Link></div><div className="input-with-icon password-input"><i className="bi bi-lock" /><input id="password" type={showPassword ? "text" : "password"} className={`form-control auth-input${errors.password ? " is-invalid" : ""}`} placeholder="Your password" autoComplete="current-password" {...register("password", { required: "Password is required" })} /><button type="button" className="visibility-toggle" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password visibility"><i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} /></button></div>{errors.password && <p className="field-error">{errors.password.message}</p>}</div>
          <button type="submit" disabled={loading} className="signup-btn">{loading ? <><span className="spinner-border spinner-border-sm" /> Logging in...</> : <>Log in <i className="bi bi-arrow-right" /></>}</button>
        </form>
      ) : (
        <form className="signup-form" onSubmit={requestPhoneCode} noValidate>
          <div className="form-field"><label className="auth-label" htmlFor="login-phone">Mobile number</label><div className="whatsapp-phone-input"><span>+91</span><input id="login-phone" type="tel" inputMode="numeric" autoComplete="tel-national" value={phoneDigits} onChange={(event) => { setPhoneDigits(normalizeIndianPhoneDigits(event.target.value)); setChallengeToken(""); setOtpError(""); }} placeholder="10-digit mobile number" /></div></div>
          <button type="submit" disabled={loading || Boolean(challengeToken)} className="signup-btn">{loading ? <><span className="spinner-border spinner-border-sm" /> Sending code...</> : <>Send verification code <i className="bi bi-arrow-right" /></>}</button>
          {otpError && !challengeToken && <p className="whatsapp-auth-error" role="alert">{otpError}</p>}
          <p className="mobile-login-note">We’ll send a one-time code to your verified number.</p>
        </form>
      )}
      {challengeToken && <section className="whatsapp-login-code mt-3">
        <p className="whatsapp-auth-copy">Enter the code sent to this mobile number.</p>
        <OtpCodeEntry purpose="mobile_login" challengeToken={challengeToken} loading={loading} errorMessage={otpError} onVerify={verifyPhoneCode} onResend={resendPhoneCode} />
      </section>}
      <div className="text-center my-3"><span className="text-muted small">or continue with</span></div>
      <div className="d-flex justify-content-center"><GoogleSignInButton onCredential={onGoogleCredential} disabled={loading} /></div>
      <p className="login-prompt">New to LetsRento? <Link to="/signup">Create an account</Link></p>
    </section>
  </main>;
};

export default Login;
