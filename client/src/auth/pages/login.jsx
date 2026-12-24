import BrandLogo from "../../components/BrandLogo";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { googleSignIn, loginUser, resendWhatsAppOtp, sendPhoneOtp, verifyWhatsAppOtp } from "../../services/authApi";
import { useAuth } from "../../context/AuthContext";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import OtpCodeEntry from "../components/OtpCodeEntry";
import "../auth.css";

const normalizePhoneInput = (value) => {
  const raw = String(value || "").trim();
  if (!/^[+\d\s().-]+$/.test(raw)) return "";
  const digits = raw.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : "";
};

const Login = () => {
  const { register, handleSubmit, watch, formState: { errors } } = useForm();
  const { signIn, beginPhoneVerification, beginGoogleRegistration } = useAuth();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [challengeToken, setChallengeToken] = useState("");
  const [otpError, setOtpError] = useState("");
  const identifier = watch("identifier", "");
  const phoneNumber = normalizePhoneInput(identifier);
  const phoneMode = Boolean(phoneNumber);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    setChallengeToken("");
    setOtpError("");
  }, [identifier]);

  const rememberRedirect = () => {
    const postAuthRedirect = searchParams.get("redirect");
    if (postAuthRedirect?.startsWith("/") && !postAuthRedirect.startsWith("//")) {
      sessionStorage.setItem("letsrento_post_auth_redirect", postAuthRedirect);
    }
  };

  const onSubmit = async (data) => {
    if (phoneMode) {
      try {
        setLoading(true);
        setOtpError("");
        const response = await sendPhoneOtp(phoneNumber, "mobile_login");
        setChallengeToken(response.challengeToken);
        toast.success("If this number can be used, a WhatsApp code has been sent.");
      } catch (error) {
        setOtpError(error.response?.data?.message || "Could not send a WhatsApp code.");
      } finally {
        setLoading(false);
      }
      return;
    }
    return loginWithPassword(data);
  };

  const loginWithPassword = async (data) => {
    try {
      setLoading(true);
      rememberRedirect();
      const postAuthRedirect = searchParams.get("redirect");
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
        : postAuthRedirect || response.redirectTo || (response.user.activeRole === "owner" ? "/seller" : "/buyer"), { replace: true });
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
      navigate(response.needsProfile ? response.redirectTo : response.redirectTo || "/buyer", { replace: true });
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
      const postAuthRedirect = searchParams.get("redirect");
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
      navigate(response.needsProfile ? response.redirectTo : postAuthRedirect || response.redirectTo || "/buyer", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return <main className="auth-page">
    <section className="login-card" aria-labelledby="login-heading">
      <Link className="auth-brand" to="/"><BrandLogo /></Link>
      <div className="login-heading"><p className="eyebrow">Welcome back</p><h1 id="login-heading">Log in to your account</h1><p>Continue with your email, username, or mobile number.</p></div>
      <form className="signup-form" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="form-field"><label className="auth-label" htmlFor="identifier">Email, username or mobile number</label><div className="input-with-icon"><i className={phoneMode ? "bi bi-telephone" : "bi bi-person"} /><input id="identifier" type="text" className={`form-control auth-input${errors.identifier ? " is-invalid" : ""}`} placeholder="Email, username, or +91 mobile" autoComplete="username" {...register("identifier", { required: "Enter your email, username, or mobile number" })} /></div>{errors.identifier && <p className="field-error">{errors.identifier.message}</p>}</div>
        {!phoneMode && <div className="form-field"><div className="label-row"><label className="auth-label" htmlFor="password">Password</label><Link to="/forgot-password">Forgot password?</Link></div><div className="input-with-icon password-input"><i className="bi bi-lock" /><input id="password" type={showPassword ? "text" : "password"} className={`form-control auth-input${errors.password ? " is-invalid" : ""}`} placeholder="Your password" autoComplete="current-password" {...register("password", { required: !phoneMode && "Password is required" })} /><button type="button" className="visibility-toggle" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password visibility"><i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} /></button></div>{errors.password && <p className="field-error">{errors.password.message}</p>}</div>}
        <button type="submit" disabled={loading} className="signup-btn">{loading ? <><span className="spinner-border spinner-border-sm" /> {phoneMode ? "Sending code..." : "Logging in..."}</> : phoneMode ? <>Send WhatsApp code <i className="bi bi-arrow-right" /></> : <>Log in <i className="bi bi-arrow-right" /></>}</button>
      </form>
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
