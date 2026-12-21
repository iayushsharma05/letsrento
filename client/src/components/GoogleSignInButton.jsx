import { useEffect, useRef, useState } from "react";
import api from "../services/api";
import { BusyLabel } from "./LoadingStates";

const GOOGLE_SCRIPT = "https://accounts.google.com/gsi/client";

const GoogleSignInButton = ({ onCredential, disabled = false }) => {
  const containerRef = useRef(null);
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;
  const [serverClientId, setServerClientId] = useState("");
  const [configError, setConfigError] = useState("");
  const [scriptError, setScriptError] = useState("");
  const [configLoading, setConfigLoading] = useState(!import.meta.env.VITE_GOOGLE_CLIENT_ID);
  const [scriptLoading, setScriptLoading] = useState(false);
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || serverClientId;

  useEffect(() => {
    if (import.meta.env.VITE_GOOGLE_CLIENT_ID) return undefined;
    let active = true;
    api.get("/auth/config")
      .then(({ data }) => {
        if (active && data.googleClientId) setServerClientId(data.googleClientId);
      })
      .catch(() => {
        if (active) setConfigError("Could not load Google sign-in settings. Check the API server connection.");
      })
      .finally(() => {
        if (active) setConfigLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!clientId || !containerRef.current) return undefined;
    let active = true;
    const renderButton = () => {
      if (!active || !window.google?.accounts?.id || !containerRef.current) return;
      containerRef.current.replaceChildren();
      setScriptError("");
      window.__letsRentoGoogleCredentialHandler = (credential) => callbackRef.current(credential);
      if (window.__letsRentoGoogleClientId !== clientId) {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) window.__letsRentoGoogleCredentialHandler?.(response.credential);
          },
        });
        window.__letsRentoGoogleClientId = clientId;
      }
      window.google.accounts.id.renderButton(containerRef.current, {
        theme: "outline",
        size: "large",
        shape: "pill",
        text: "continue_with",
        width: 320,
      });
      setScriptLoading(false);
    };
    const handleScriptError = () => {
      if (!active) return;
      setScriptLoading(false);
      setScriptError("Google sign-in could not be loaded. Please try again later.");
      callbackRef.current(null, "Google sign-in could not be loaded.");
    };

    const existingScript = document.querySelector(`script[src="${GOOGLE_SCRIPT}"]`);
    if (window.google?.accounts?.id) {
      renderButton();
    } else if (existingScript) {
      setScriptLoading(true);
      existingScript.addEventListener("load", renderButton, { once: true });
      existingScript.addEventListener("error", handleScriptError, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = GOOGLE_SCRIPT;
      script.async = true;
      script.defer = true;
      setScriptLoading(true);
      script.onload = renderButton;
      script.onerror = handleScriptError;
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      existingScript?.removeEventListener("load", renderButton);
      existingScript?.removeEventListener("error", handleScriptError);
    };
  }, [clientId]);

  if (!clientId) {
    return <div className="w-100 text-center">
      <button type="button" className="btn btn-outline-secondary rounded-pill w-100 py-2" disabled>
        <BusyLabel busy={configLoading} label="Loading sign-in settings…"><i className="bi bi-google me-2" aria-hidden="true" />Continue with Google</BusyLabel>
      </button>
      <small className="d-block text-muted mt-2">{configError || (configLoading ? "Loading Google sign-in settings…" : "Configure GOOGLE_CLIENT_ID on the server to enable Google sign-in.")}</small>
    </div>;
  }
  return <div className={disabled ? "google-signin google-signin--disabled" : "google-signin"} style={disabled ? { opacity: 0.6, pointerEvents: "none" } : undefined} aria-label="Continue with Google">
    <div ref={containerRef} />
    {scriptLoading && <BusyLabel busy label="Loading Google sign-in…" />}
    {disabled && <BusyLabel busy label="Signing in…" />}
    {scriptError && <small className="d-block text-danger mt-2" role="alert">{scriptError}</small>}
  </div>;
};

export default GoogleSignInButton;
