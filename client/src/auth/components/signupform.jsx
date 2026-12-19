import { useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { Link, useNavigate } from "react-router-dom";
import { signupUser } from "../../services/authApi";
import { googleSignIn } from "../../services/authApi";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import { useAuth } from "../../context/AuthContext";

const SignupForm = () => {
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm();

  const onSubmit = async (data) => {
    try {
      setLoading(true);
      const { terms, ...signupData } = data;
      const response = await signupUser(signupData);
      toast.success(response.message || "Account created successfully");
      navigate("/login", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Signup failed");
    } finally {
      setLoading(false);
    }
  };

  const inputClass = (error) => `form-control auth-input${error ? " is-invalid" : ""}`;
  const onGoogleCredential = async (credential, errorMessage) => {
    if (errorMessage) return toast.error(errorMessage);
    if (!credential) return;
    try {
      setLoading(true);
      const response = await googleSignIn(credential);
      if (response.requiresOtp) {
        sessionStorage.setItem("letsrento_verification_token", response.verificationToken);
        sessionStorage.setItem("letsrento_verification_mobile", response.mobile || "");
        navigate("/verify-account", { replace: true });
        return;
      }
      signIn(response.user, response.token);
      toast.success(response.message);
      navigate(response.redirectTo || "/buyer", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="signup-card" aria-labelledby="signup-heading">
      <div className="signup-card__header">
        <div className="signup-card__icon"><i className="bi bi-house-heart-fill" /></div>
        <p className="eyebrow">Start your rental journey</p>
        <h2 id="signup-heading">Create your account</h2>
        <p>Everything you need to find a home, with no broker in between.</p>
      </div>

      <form className="signup-form" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="row g-3">
          <div className="col-sm-6">
            <label className="auth-label" htmlFor="firstName">First name</label>
            <div className="input-with-icon">
              <i className="bi bi-person" aria-hidden="true" />
              <input id="firstName" type="text" className={inputClass(errors.firstName)} placeholder="Aarav" autoComplete="given-name" {...register("firstName", { required: "First name is required" })} />
            </div>
            {errors.firstName && <p className="field-error">{errors.firstName.message}</p>}
          </div>
          <div className="col-sm-6">
            <label className="auth-label" htmlFor="lastName">Last name</label>
            <div className="input-with-icon">
              <i className="bi bi-person" aria-hidden="true" />
              <input id="lastName" type="text" className={inputClass(errors.lastName)} placeholder="Sharma" autoComplete="family-name" {...register("lastName", { required: "Last name is required" })} />
            </div>
            {errors.lastName && <p className="field-error">{errors.lastName.message}</p>}
          </div>
        </div>

        <div className="form-field">
          <label className="auth-label" htmlFor="username">Username</label>
          <div className="input-with-icon">
            <i className="bi bi-at" aria-hidden="true" />
            <input id="username" type="text" className={inputClass(errors.username)} placeholder="Choose a username" autoComplete="username" {...register("username", { required: "Username is required" })} />
          </div>
          {errors.username && <p className="field-error">{errors.username.message}</p>}
        </div>

        <div className="form-field">
          <label className="auth-label" htmlFor="email">Email address</label>
          <div className="input-with-icon">
            <i className="bi bi-envelope" aria-hidden="true" />
            <input id="email" type="email" className={inputClass(errors.email)} placeholder="you@example.com" autoComplete="email" {...register("email", { required: "Email address is required", pattern: { value: /^\S+@\S+\.\S+$/, message: "Enter a valid email address" } })} />
          </div>
          {errors.email && <p className="field-error">{errors.email.message}</p>}
        </div>

        <div className="form-field">
          <label className="auth-label" htmlFor="phone">Phone number</label>
          <div className="input-with-icon">
            <i className="bi bi-telephone" aria-hidden="true" />
            <input id="phone" type="tel" className={inputClass(errors.phone)} placeholder="Your mobile number" autoComplete="tel" {...register("phone", { required: "Phone number is required" })} />
          </div>
          {errors.phone && <p className="field-error">{errors.phone.message}</p>}
        </div>

        <div className="form-field">
          <label className="auth-label" htmlFor="password">Password</label>
          <div className="input-with-icon password-input">
            <i className="bi bi-lock" aria-hidden="true" />
            <input id="password" type={showPassword ? "text" : "password"} className={inputClass(errors.password)} placeholder="At least 8 characters" autoComplete="new-password" {...register("password", { required: "Password is required", minLength: { value: 8, message: "Use at least 8 characters" } })} />
            <button type="button" className="visibility-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"}><i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} /></button>
          </div>
          {errors.password && <p className="field-error">{errors.password.message}</p>}
        </div>

        <div className="form-field">
          <label className="auth-label" htmlFor="confirmPassword">Confirm password</label>
          <div className="input-with-icon password-input">
            <i className="bi bi-shield-lock" aria-hidden="true" />
            <input id="confirmPassword" type={showConfirmPassword ? "text" : "password"} className={inputClass(errors.confirmPassword)} placeholder="Re-enter your password" autoComplete="new-password" {...register("confirmPassword", { required: "Please confirm your password", validate: (value) => value === watch("password") || "Passwords do not match" })} />
            <button type="button" className="visibility-toggle" onClick={() => setShowConfirmPassword((visible) => !visible)} aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}><i className={`bi ${showConfirmPassword ? "bi-eye-slash" : "bi-eye"}`} /></button>
          </div>
          {errors.confirmPassword && <p className="field-error">{errors.confirmPassword.message}</p>}
        </div>

        <label className="terms-check">
          <input type="checkbox" {...register("terms", { required: "Please accept the terms to continue" })} />
          <span>I agree to LetsRento's <a href="#terms">Terms of Service</a> and <a href="#privacy">Privacy Policy</a>.</span>
        </label>
        {errors.terms && <p className="field-error terms-error">{errors.terms.message}</p>}

        <button type="submit" disabled={loading} className="signup-btn">
          {loading ? <><span className="spinner-border spinner-border-sm" aria-hidden="true" /> Creating account...</> : <>Create account <i className="bi bi-arrow-right" /></>}
        </button>
      </form>

      <div className="text-center my-3"><span className="text-muted small">or sign up with</span></div>
      <div className="d-flex justify-content-center"><GoogleSignInButton onCredential={onGoogleCredential} disabled={loading} /></div>
      <p className="login-prompt">Already have an account? <Link to="/login">Log in</Link></p>
    </section>
  );
};

export default SignupForm;
