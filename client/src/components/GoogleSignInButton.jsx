import { useEffect, useRef, useState } from "react";
import api from "../services/api";

const GOOGLE_SCRIPT = "https://accounts.google.com/gsi/client";

const GoogleSignInButton = ({ onCredential, disabled = false }) => {
  const containerRef = useRef(null);
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;
  const [serverClientId, setServerClientId] = useState("");
  const [configError, setConfigError] = useState("");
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
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!clientId || !containerRef.current) return undefined;
    let active = true;
    const renderButton = () => {
      if (!active || !window.google?.accounts?.id || !containerRef.current) return;
      containerRef.current.replaceChildren();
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
    };

    const existingScript = document.querySelector(`script[src="${GOOGLE_SCRIPT}"]`);
    if (window.google?.accounts?.id) {
      renderButton();
    } else if (existingScript) {
      existingScript.addEventListener("load", renderButton, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = GOOGLE_SCRIPT;
      script.async = true;
      script.defer = true;
      script.onload = renderButton;
      script.onerror = () => callbackRef.current(null, "Google sign-in could not be loaded.");
      document.head.appendChild(script);
    }

    return () => { active = false; };
  }, [clientId]);

  if (!clientId) {
    return <div className="w-100 text-center">
      <button type="button" className="btn btn-outline-secondary rounded-pill w-100 py-2" disabled>
        <i className="bi bi-google me-2" aria-hidden="true" />Continue with Google
      </button>
      <small className="d-block text-muted mt-2">{configError || "Configure GOOGLE_CLIENT_ID on the server to enable Google sign-in."}</small>
    </div>;
  }
  return <div ref={containerRef} className={disabled ? "google-signin google-signin--disabled" : "google-signin"} style={disabled ? { opacity: 0.6, pointerEvents: "none" } : undefined} aria-label="Continue with Google" />;
};

export default GoogleSignInButton;
