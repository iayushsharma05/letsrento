import { useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { googleSignIn, loginUser } from "../../services/authApi";
import { useAuth } from "../../context/AuthContext";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import "../auth.css";

const Login = () => {
  const { register, handleSubmit, formState: { errors } } = useForm();
  const { signIn } = useAuth();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const onSubmit = async (data) => {
    try {
      setLoading(true);
      const postAuthRedirect = searchParams.get("redirect");
      if (postAuthRedirect?.startsWith("/") && !postAuthRedirect.startsWith("//")) {
        sessionStorage.setItem("letsrento_post_auth_redirect", postAuthRedirect);
      }
      const response = await loginUser(data);
      if (response.requiresOtp) {
        sessionStorage.setItem("letsrento_verification_token", response.verificationToken);
        sessionStorage.setItem("letsrento_verification_mobile", response.mobile || "");
        navigate("/verify-account", { replace: true });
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

  const onGoogleCredential = async (credential, errorMessage) => {
    if (errorMessage) return toast.error(errorMessage);
    if (!credential) return;
    try {
      setLoading(true);
      const postAuthRedirect = searchParams.get("redirect");
      if (postAuthRedirect?.startsWith("/") && !postAuthRedirect.startsWith("//")) {
        sessionStorage.setItem("letsrento_post_auth_redirect", postAuthRedirect);
      }
      const response = await googleSignIn(credential);
      if (response.requiresOtp) {
        sessionStorage.setItem("letsrento_verification_token", response.verificationToken);
        sessionStorage.setItem("letsrento_verification_mobile", response.mobile || "");
        navigate("/verify-account", { replace: true });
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

  return <main className="auth-page"><div className="auth-orb auth-orb--left" /><div className="auth-orb auth-orb--right" />
    <section className="login-card" aria-labelledby="login-heading">
      <Link className="auth-brand" to="/"><i className="bi bi-buildings-fill" /> LetsRento</Link>
      <div className="login-heading"><p className="eyebrow">Welcome back</p><h1 id="login-heading">Log in to your account</h1><p>Use your email or username and password.</p></div>
      <form className="signup-form" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="form-field"><label className="auth-label" htmlFor="identifier">Email or username</label><div className="input-with-icon"><i className="bi bi-person" /><input id="identifier" type="text" className={`form-control auth-input${errors.identifier ? " is-invalid" : ""}`} placeholder="you@example.com or username" autoComplete="username" {...register("identifier", { required: "Email or username is required" })} /></div>{errors.identifier && <p className="field-error">{errors.identifier.message}</p>}</div>
        <div className="form-field"><div className="label-row"><label className="auth-label" htmlFor="password">Password</label><Link to="/forgot-password">Forgot password?</Link></div><div className="input-with-icon password-input"><i className="bi bi-lock" /><input id="password" type={showPassword ? "text" : "password"} className={`form-control auth-input${errors.password ? " is-invalid" : ""}`} placeholder="Your password" autoComplete="current-password" {...register("password", { required: "Password is required" })} /><button type="button" className="visibility-toggle" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password visibility"><i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} /></button></div>{errors.password && <p className="field-error">{errors.password.message}</p>}</div>
        <button type="submit" disabled={loading} className="signup-btn">{loading ? <><span className="spinner-border spinner-border-sm" /> Logging in...</> : <>Log in <i className="bi bi-arrow-right" /></>}</button>
      </form>
      <div className="text-center my-3"><span className="text-muted small">or</span></div>
      <div className="d-flex justify-content-center"><GoogleSignInButton onCredential={onGoogleCredential} disabled={loading} /></div>
      <p className="login-prompt">New to LetsRento? <Link to="/signup">Create an account</Link></p>
    </section>
  </main>;
};

export default Login;
