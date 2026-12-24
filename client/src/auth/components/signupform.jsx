import BrandLogo from "../../components/BrandLogo";
import { useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { Link, useNavigate } from "react-router-dom";
import { completeRegistration, googleSignIn, resendWhatsAppOtp, signupUser, verifyWhatsAppOtp } from "../../services/authApi";
import GoogleSignInButton from "../../components/GoogleSignInButton";
import { useAuth } from "../../context/AuthContext";
import OtpCodeEntry from "./OtpCodeEntry";
import PasswordFields from "./PasswordFields";
import { normalizeIndianPhoneDigits } from "../../utils/phone";

const SignupForm = () => {
  const navigate = useNavigate();
  const { signIn, beginPhoneVerification, beginGoogleRegistration } = useAuth();
  const [step, setStep] = useState("details");
  const [loading, setLoading] = useState(false);
  const [challengeToken, setChallengeToken] = useState("");
  const [registrationToken, setRegistrationToken] = useState("");
  const [pendingPhone, setPendingPhone] = useState("");
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ shouldUnregister: false });

  const onSubmit = async (data) => {
    try {
      setLoading(true);
      setError("");
      const response = await signupUser({
        firstName: data.firstName,
        lastName: data.lastName,
        username: data.username,
        email: data.email,
        phone: data.phone,
        terms: data.terms,
      });
      setPendingPhone(data.phone);
      setChallengeToken(response.challengeToken);
      setStep("phone");
      toast.success("A WhatsApp verification code has been sent.");
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Could not start registration.");
    } finally {
      setLoading(false);
    }
  };

  const verifyPhone = async (otp) => {
    try {
      setLoading(true);
      setError("");
      const response = await verifyWhatsAppOtp(challengeToken, otp, "registration");
      setRegistrationToken(response.registrationToken);
      setStep("password");
      toast.success("Mobile number verified. Create your password.");
    } catch (verifyError) {
      setError(verifyError.response?.data?.message || "Could not verify your mobile number.");
    } finally {
      setLoading(false);
    }
  };

  const resendPhoneCode = async () => {
    try {
      setError("");
      await resendWhatsAppOtp(challengeToken, "registration");
      return true;
    } catch (resendError) {
      setError(resendError.response?.data?.message || "Could not resend your WhatsApp code.");
      return false;
    }
  };

  const createAccount = async (event) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const response = await completeRegistration({ registrationToken, password, confirmPassword });
      signIn(response.user, response.token);
      toast.success(response.message);
      navigate(response.redirectTo || "/complete-profile", { replace: true });
    } catch (createError) {
      setError(createError.response?.data?.message || "Could not create your account.");
    } finally {
      setLoading(false);
    }
  };

  const restartAtDetails = () => {
    setChallengeToken("");
    setRegistrationToken("");
    setStep("details");
    setError("");
  };

  const onGoogleCredential = async (credential, errorMessage) => {
    if (errorMessage) return toast.error(errorMessage);
    if (!credential) return;
    try {
      setLoading(true);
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
      navigate(response.redirectTo || "/buyer", { replace: true });
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Google sign-in failed.");
    } finally {
      setLoading(false);
    }
  };

  const inputClass = (errorState) => `form-control auth-input${errorState ? " is-invalid" : ""}`;
  const stepNumber = step === "details" ? 1 : step === "phone" ? 2 : 3;
  const phoneField = register("phone", {
    required: "Phone number is required",
    pattern: { value: /^[6-9]\d{9}$/, message: "Enter a valid 10-digit Indian mobile number." },
  });

  return (
    <section className="signup-card" aria-labelledby="signup-heading">
      <div className="signup-card__header">
        <BrandLogo className="brand-centered d-lg-none" />
        <p className="eyebrow">Step {stepNumber} of 3</p>
        <h2 id="signup-heading">{step === "details" ? "Create your account" : step === "phone" ? "Verify your mobile" : "Create a password"}</h2>
        <p>{step === "details"
          ? "Start with your details. We will verify your mobile number before account creation."
          : step === "phone"
            ? "Confirm your number with a WhatsApp code. Your email is not used for OTP verification."
            : "Your account is created only after mobile verification and password setup."}</p>
      </div>

      {step === "details" && <>
        <form className="signup-form" onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="row g-3">
            <div className="col-sm-6">
              <label className="auth-label" htmlFor="firstName">First name</label>
              <div className="input-with-icon"><i className="bi bi-person" aria-hidden="true" />
                <input id="firstName" type="text" className={inputClass(errors.firstName)} placeholder="Aarav" autoComplete="given-name" {...register("firstName", { required: "First name is required", maxLength: { value: 50, message: "Use 50 characters or fewer." } })} />
              </div>
              {errors.firstName && <p className="field-error">{errors.firstName.message}</p>}
            </div>
            <div className="col-sm-6">
              <label className="auth-label" htmlFor="lastName">Last name</label>
              <div className="input-with-icon"><i className="bi bi-person" aria-hidden="true" />
                <input id="lastName" type="text" className={inputClass(errors.lastName)} placeholder="Sharma" autoComplete="family-name" {...register("lastName", { required: "Last name is required", maxLength: { value: 50, message: "Use 50 characters or fewer." } })} />
              </div>
              {errors.lastName && <p className="field-error">{errors.lastName.message}</p>}
            </div>
          </div>

          <div className="form-field">
            <label className="auth-label" htmlFor="username">Username</label>
            <div className="input-with-icon"><i className="bi bi-at" aria-hidden="true" />
              <input id="username" type="text" className={inputClass(errors.username)} placeholder="Choose a username" autoComplete="username" {...register("username", { required: "Username is required", pattern: { value: /^[a-zA-Z0-9._-]{3,30}$/, message: "Use 3–30 letters, numbers, dots, underscores, or hyphens." } })} />
            </div>
            {errors.username && <p className="field-error">{errors.username.message}</p>}
          </div>

          <div className="form-field">
            <label className="auth-label" htmlFor="email">Email address</label>
            <div className="input-with-icon"><i className="bi bi-envelope" aria-hidden="true" />
              <input id="email" type="email" className={inputClass(errors.email)} placeholder="you@example.com" autoComplete="email" {...register("email", { required: "Email address is required", pattern: { value: /^\S+@\S+\.\S+$/, message: "Enter a valid email address." } })} />
            </div>
            {errors.email && <p className="field-error">{errors.email.message}</p>}
          </div>

          <div className="form-field">
            <label className="auth-label" htmlFor="phone">Mobile number</label>
            <div className="auth-phone-field">
              <span>+91</span>
              <input
                id="phone"
                type="tel"
                inputMode="numeric"
                className={inputClass(errors.phone)}
                placeholder="10-digit mobile number"
                autoComplete="tel-national"
                {...phoneField}
                onChange={(event) => {
                  event.currentTarget.value = normalizeIndianPhoneDigits(event.currentTarget.value);
                  return phoneField.onChange(event);
                }}
              />
            </div>
            {errors.phone && <p className="field-error">{errors.phone.message}</p>}
          </div>

          <label className="terms-check">
            <input type="checkbox" {...register("terms", { required: "Please accept the terms to continue." })} />
            <span>I agree to LetsRento's <a href="#terms">Terms of Service</a> and <a href="#privacy">Privacy Policy</a>.</span>
          </label>
          {errors.terms && <p className="field-error terms-error">{errors.terms.message}</p>}

          <button type="submit" disabled={loading} className="signup-btn">
            {loading ? <><span className="spinner-border spinner-border-sm" aria-hidden="true" /> Sending WhatsApp code…</> : <>Continue <i className="bi bi-arrow-right" /></>}
          </button>
        </form>
        <div className="text-center my-3"><span className="text-muted small">or</span></div>
        <div className="d-flex justify-content-center"><GoogleSignInButton onCredential={onGoogleCredential} disabled={loading} /></div>
        <p className="login-prompt">Already have an account? <Link to="/login">Log in</Link></p>
      </>}

      {step === "phone" && <>
        <p className="whatsapp-auth-copy mb-3">Code sent to <strong>+91 {pendingPhone}</strong>.</p>
        <OtpCodeEntry purpose="registration" challengeToken={challengeToken} loading={loading} errorMessage={error} onVerify={verifyPhone} onResend={resendPhoneCode} />
        <button type="button" className="whatsapp-auth-change mt-3" onClick={restartAtDetails} disabled={loading}>Edit details or mobile number</button>
      </>}

      {step === "password" && <>
        <form className="signup-form" onSubmit={createAccount}>
          <PasswordFields
            password={password}
            confirmPassword={confirmPassword}
            setPassword={setPassword}
            setConfirmPassword={setConfirmPassword}
          />
          {error && <p className="whatsapp-auth-error" role="alert">{error}</p>}
          <button type="submit" className="signup-btn" disabled={loading || password.length < 8 || password !== confirmPassword}>
            {loading ? <><span className="spinner-border spinner-border-sm" aria-hidden="true" /> Creating account…</> : <>Create account <i className="bi bi-arrow-right" /></>}
          </button>
        </form>
        <button type="button" className="whatsapp-auth-change mt-3" onClick={restartAtDetails} disabled={loading}>Back to personal details</button>
      </>}
    </section>
  );
};

export default SignupForm;
