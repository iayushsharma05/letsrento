import BrandLogo from "../components/BrandLogo";
import AccountStatus from "../components/AccountStatus";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useLocation, useNavigate } from "react-router-dom";
import {
  getPhoneVerificationSession,
  resendWhatsAppOtp,
  sendPhoneOtp,
  updateProfile,
  verifyWhatsAppOtp,
} from "../services/authApi";
import { useAuth } from "../context/AuthContext";
import { LOCATION_STORAGE_KEY } from "../services/location";
import { BusyLabel } from "../components/LoadingStates";
import OtpCodeEntry from "../auth/components/OtpCodeEntry";
import VerifiedBadge from "../components/VerifiedBadge";
import { isValidIndianPhoneDigits, normalizeIndianPhoneDigits } from "../utils/phone";

const CompleteProfile = () => {
  const { user, updateUser, signIn, signOut } = useAuth();
  const navigate = useNavigate();
  const fromProfile = useLocation().state?.fromProfile;
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const isPhoneVerified = user?.isPhoneVerified === true;
  const canDeferPhoneVerification = user?.phoneVerificationDeferred === true;
  const [form, setForm] = useState({
    firstName: user.firstName || "", lastName: user.lastName || "", email: user.email || "",
    username: user.username || "", phone: normalizeIndianPhoneDigits(user.phone || user.mobile || ""),
    gender: user.gender === "Prefer not to say" ? "" : user.gender || "", city: user.city || "",
  });
  const [locationStatus, setLocationStatus] = useState(user.city ? "" : "We can use your location to set your city.");
  const locationRequested = useRef(false);
  const cityEdited = useRef(false);

  const leaveSetup = async () => {
    if (fromProfile) {
      navigate("/profile", { replace: true });
      return;
    }
    try {
      setLeaving(true);
      await signOut();
      navigate("/login", { replace: true });
    } finally {
      setLeaving(false);
    }
  };

  const detectLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus("Location is unavailable in this browser. Enter your city manually.");
      return;
    }
    setDetectingLocation(true);
    setLocationStatus("Requesting location permission…");
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const currentLocation = { lat: coords.latitude, lng: coords.longitude };
      localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(currentLocation));
      setLocationStatus("Location detected. Looking up your city…");
      try {
        const query = new URLSearchParams({ format: "jsonv2", addressdetails: "1", lat: String(coords.latitude), lon: String(coords.longitude) });
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${query}`, { headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("Location lookup failed.");
        const result = await response.json();
        const address = result.address || {};
        const detectedCity = address.city || address.town || address.village || address.municipality || address.county || "";
        if (detectedCity && !cityEdited.current) setForm((current) => ({ ...current, city: detectedCity }));
        setLocationStatus(detectedCity
          ? `City detected: ${detectedCity}. You can change it below.`
          : "Location detected. Enter your city manually if it is not shown.");
      } catch {
        setLocationStatus("Location was saved for nearby searches, but city lookup failed. Enter your city manually.");
      } finally {
        setDetectingLocation(false);
      }
    }, (error) => {
      setDetectingLocation(false);
      const denied = error.code === error.PERMISSION_DENIED;
      setLocationStatus(denied
        ? "Location permission was denied. You can enter your city manually or allow location access."
        : "Could not detect your location. You can enter your city manually.");
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  }, []);

  useEffect(() => {
    if (locationRequested.current || user.city) return;
    locationRequested.current = true;
    detectLocation();
  }, [detectLocation, user.city]);

  const submit = async (event) => {
    event.preventDefault();
    if (!isPhoneVerified && !canDeferPhoneVerification) {
      toast.error("Verify your mobile number before completing your profile.");
      return;
    }
    try {
      setSaving(true);
      const { phone: enteredPhone, ...profileDetails } = form;
      const response = await updateProfile({
        ...profileDetails,
        ...(isPhoneVerified ? { phone: `+91${enteredPhone}` } : {}),
      });
      updateUser(response.user);
      toast.success(response.message);
      navigate(fromProfile ? "/profile" : "/choose-role", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not complete profile");
    } finally {
      setSaving(false);
    }
  };

  const change = (event) => {
    if (event.target.name === "city") cityEdited.current = true;
    const value = event.target.name === "phone"
      ? normalizeIndianPhoneDigits(event.target.value)
      : event.target.value;
    setForm((current) => ({ ...current, [event.target.name]: value }));
  };

  const requestPhoneOtp = async () => {
    if (!isValidIndianPhoneDigits(form.phone)) {
      setPhoneError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    try {
      setPhoneLoading(true);
      setPhoneError("");
      const session = verificationToken
        ? { verificationToken }
        : await getPhoneVerificationSession();
      if (!session.verificationToken) {
        if (session.user?.isPhoneVerified === true) {
          setForm((current) => ({ ...current, phone: normalizeIndianPhoneDigits(session.user.phone || session.user.mobile) }));
          updateUser(session.user);
          setPhoneError("This mobile number is already verified.");
        } else {
          setPhoneError("Mobile verification session is unavailable. Sign in again and retry.");
        }
        return;
      }
      setVerificationToken(session.verificationToken);
      const challenge = await sendPhoneOtp(`+91${form.phone}`, "account_verification", {
        verificationToken: session.verificationToken,
      });
      setChallengeToken(challenge.challengeToken);
      toast.success("A WhatsApp verification code has been sent.");
    } catch (error) {
      setPhoneError(error.response?.data?.message || "Could not send a WhatsApp code.");
    } finally {
      setPhoneLoading(false);
    }
  };

  const verifyPhone = async (otp) => {
    try {
      setPhoneLoading(true);
      setPhoneError("");
      const response = await verifyWhatsAppOtp(
        challengeToken,
        otp,
        "account_verification",
        verificationToken
      );
      setForm((current) => ({ ...current, phone: normalizeIndianPhoneDigits(response.user.phone) }));
      setChallengeToken("");
      setVerificationToken("");
      signIn(response.user, response.token);
      toast.success("Mobile number verified.");
      if (fromProfile) navigate("/profile", { replace: true });
    } catch (error) {
      setPhoneError(error.response?.data?.message || "Could not verify this mobile number.");
    } finally {
      setPhoneLoading(false);
    }
  };

  const resendPhoneOtp = async () => {
    try {
      setPhoneLoading(true);
      setPhoneError("");
      await resendWhatsAppOtp(challengeToken, "account_verification", verificationToken);
      return true;
    } catch (error) {
      setPhoneError(error.response?.data?.message || "Could not resend the WhatsApp code.");
      return false;
    } finally {
      setPhoneLoading(false);
    }
  };

  const editPhone = () => {
    setChallengeToken("");
    setVerificationToken("");
    setPhoneError("");
  };

  return <main className="auth-page"><section className="login-card complete-profile">
    <BrandLogo className="brand-centered" />
    <AccountStatus user={user} />
    <button
      type="button"
      className="auth-link-button complete-profile-back d-flex align-items-center gap-2 mb-2"
      onClick={leaveSetup}
      disabled={saving || leaving}
    >
      <i className={`bi ${leaving ? "spinner-border spinner-border-sm" : "bi-arrow-left"}`} aria-hidden="true" />
      {fromProfile ? "Back to profile" : "Sign out and go back to login"}
    </button>
    <h1>Complete your profile</h1>
    <p>{isPhoneVerified
      ? "Confirm your profile and city. Manage mobile-number changes in account security settings."
      : canDeferPhoneVerification
        ? "Confirm your profile to continue. You can verify your mobile number now or later from your profile."
        : "Confirm your profile and verify your mobile number to continue."}</p>
    <form className="signup-form" onSubmit={submit}>
      <div className="form-row">
        <div className="form-field"><label className="auth-label" htmlFor="firstName">First name</label><input id="firstName" name="firstName" className="form-control auth-input" value={form.firstName} onChange={change} required /></div>
        <div className="form-field"><label className="auth-label" htmlFor="lastName">Last name</label><input id="lastName" name="lastName" className="form-control auth-input" value={form.lastName} onChange={change} required /></div>
      </div>
      <div className="form-field"><label className="auth-label" htmlFor="email">Email address</label><input id="email" name="email" type="email" className="form-control auth-input" value={form.email} readOnly /></div>
      <div className="form-row">
        <div className="form-field"><label className="auth-label" htmlFor="username">Username</label><input id="username" name="username" autoComplete="username" minLength={3} maxLength={30} className="form-control auth-input" value={form.username} onChange={change} required /></div>
        <div className="form-field"><label className="auth-label" htmlFor="gender">Gender (optional)</label><select id="gender" name="gender" className="form-select auth-input" value={form.gender} onChange={change}><option value="">Prefer not to say</option><option>Male</option><option>Female</option><option>Non-binary</option></select></div>
      </div>
      <div className="form-row">
        <div className="form-field">
          <label className="auth-label" htmlFor="phone">
            {isPhoneVerified ? <>Verified mobile number <VerifiedBadge /></> : "Mobile number"}
          </label>
          <div className="auth-phone-field">
            <span>+91</span>
            <input
              id="phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              className="form-control auth-input"
              value={form.phone}
              onChange={change}
              readOnly={isPhoneVerified}
              disabled={!isPhoneVerified && Boolean(challengeToken)}
              required={!canDeferPhoneVerification}
              aria-describedby={phoneError ? "profile-phone-error" : undefined}
            />
          </div>
          {isPhoneVerified
            ? <small className="form-text d-block">Manage mobile-number changes in account security settings.</small>
            : !challengeToken && <button type="button" className="signup-btn mt-2" onClick={requestPhoneOtp} disabled={phoneLoading}>
              <BusyLabel busy={phoneLoading} label="Sending WhatsApp code…">Send OTP <i className="bi bi-arrow-right" /></BusyLabel>
            </button>}
          {phoneError && !challengeToken && <p id="profile-phone-error" className="whatsapp-auth-error" role="alert">{phoneError}</p>}
        </div>
        <div className="form-field"><label className="auth-label" htmlFor="city">Current city</label><input id="city" name="city" className="form-control auth-input" value={form.city} onChange={change} required /></div>
      </div>
      <div>
        <button type="button" className="btn btn-link p-0" onClick={detectLocation} disabled={detectingLocation || saving}><BusyLabel busy={detectingLocation} label="Detecting location…"><i className="bi bi-geo-alt me-1" />Use my current location</BusyLabel></button>
        {locationStatus && <small className="form-text d-block" role="status">{locationStatus} Location lookup by OpenStreetMap.</small>}
      </div>
      <button className="signup-btn" disabled={saving || (!isPhoneVerified && !canDeferPhoneVerification)} type="submit"><BusyLabel busy={saving} label="Saving profile…">{fromProfile ? "Save profile" : "Continue"} <i className="bi bi-arrow-right" /></BusyLabel></button>
    </form>
    {!isPhoneVerified && challengeToken && <>
      <p className="whatsapp-auth-copy mt-3">Enter the six-digit code sent to <strong>+91 ••••••{form.phone.slice(-4)}</strong>.</p>
      <OtpCodeEntry
        purpose="account_verification"
        challengeToken={challengeToken}
        loading={phoneLoading}
        errorMessage={phoneError}
        onVerify={verifyPhone}
        onResend={resendPhoneOtp}
      />
      <button type="button" className="whatsapp-auth-change mt-3" onClick={editPhone} disabled={phoneLoading}>Edit mobile number</button>
    </>}
    {!isPhoneVerified && <small className="form-text d-block mt-2">{canDeferPhoneVerification
      ? "Mobile verification is optional for now. If you skip it, this number will not be saved. Verify later from Profile → Mobile number."
      : "Verify your mobile number before completing your profile."}</small>}
  </section></main>;
};

export default CompleteProfile;
