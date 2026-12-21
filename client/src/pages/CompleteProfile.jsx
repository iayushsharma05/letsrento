import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { updateProfile } from "../services/authApi";
import { useAuth } from "../context/AuthContext";
import { LOCATION_STORAGE_KEY } from "../services/location";
import { BusyLabel } from "../components/LoadingStates";

const CompleteProfile = () => {
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [form, setForm] = useState({ firstName: user?.firstName || "", lastName: user?.lastName || "", email: user?.email || "", gender: user?.gender || "", city: user?.city || "" });
  const [locationStatus, setLocationStatus] = useState("We can use your location to set your city and show homes nearby.");
  const locationRequested = useRef(false);
  const cityEdited = useRef(false);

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
    if (locationRequested.current) return;
    locationRequested.current = true;
    detectLocation();
  }, [detectLocation]);

  const submit = async (event) => {
    event.preventDefault();
    try {
      setSaving(true);
      const response = await updateProfile(form);
      updateUser(response.user);
      toast.success(response.message);
      navigate("/choose-role", { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not complete profile");
    } finally {
      setSaving(false);
    }
  };

  const change = (event) => {
    if (event.target.name === "city") cityEdited.current = true;
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  return <main className="auth-page"><section className="login-card" style={{ maxWidth: "620px" }}>
    <p className="eyebrow">Almost there</p>
    <h1>Complete your profile</h1>
    <p>These details help owners and tenants contact the right person. Your exact location is not shown to other users.</p>
    <form className="signup-form" onSubmit={submit}>
      <div className="form-row">
        <div className="form-field"><label className="auth-label" htmlFor="firstName">First name</label><input id="firstName" name="firstName" className="form-control auth-input" value={form.firstName} onChange={change} required /></div>
        <div className="form-field"><label className="auth-label" htmlFor="lastName">Last name</label><input id="lastName" name="lastName" className="form-control auth-input" value={form.lastName} onChange={change} required /></div>
      </div>
      <div className="form-field"><label className="auth-label" htmlFor="email">Email address</label><input id="email" name="email" type="email" className="form-control auth-input" value={form.email} onChange={change} /></div>
      <div className="form-row">
        <div className="form-field"><label className="auth-label" htmlFor="gender">Gender</label><select id="gender" name="gender" className="form-control auth-input" value={form.gender} onChange={change}><option value="">Prefer not to say</option><option>Male</option><option>Female</option><option>Non-binary</option><option>Prefer not to say</option></select></div>
        <div className="form-field"><label className="auth-label" htmlFor="city">Current city</label><input id="city" name="city" className="form-control auth-input" value={form.city} onChange={change} required /><small className="form-text">{locationStatus} Location lookup by OpenStreetMap.</small><button type="button" className="btn btn-link p-0 mt-2" onClick={detectLocation} disabled={detectingLocation || saving}><BusyLabel busy={detectingLocation} label="Detecting location…"><i className="bi bi-geo-alt me-1" />Use my current location</BusyLabel></button></div>
      </div>
      <button className="signup-btn" disabled={saving} type="submit"><BusyLabel busy={saving} label="Saving profile…">Continue <i className="bi bi-arrow-right" /></BusyLabel></button>
    </form>
  </section></main>;
};

export default CompleteProfile;
