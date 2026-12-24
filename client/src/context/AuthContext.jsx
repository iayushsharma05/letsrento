import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentUser, logoutUser, refreshSession } from "../services/authApi";

import { disablePushNotifications } from "../services/pushNotifications";

const AuthContext = createContext();
const SESSION_KEY = "letsrento_token";
const USER_KEY = "letsrento_user";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [phoneVerification, setPhoneVerification] = useState(null);
  const [googleRegistration, setGoogleRegistration] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const handleSessionRefreshed = (event) => {
      if (active && event.detail?.user) setUser(event.detail.user);
    };
    const handleSessionExpired = () => {
      if (active) {
        setUser(null);
        setPhoneVerification(null);
        setGoogleRegistration(null);
      }
    };
    const handlePhoneVerificationRequired = (event) => {
      if (!active || !event.detail?.token) return;
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(USER_KEY);
      setUser(null);
      setPhoneVerification({ token: event.detail.token, user: event.detail.user || null });
      setGoogleRegistration(null);
    };
    const handleStorage = (event) => {
      if (!active) return;
      if (event.key === SESSION_KEY && event.newValue === null) {
        setUser(null);
        setPhoneVerification(null);
        setGoogleRegistration(null);
      } else if (event.key === USER_KEY) {
        if (!event.newValue) {
          setUser(null);
          return;
        }
        try {
          setUser(JSON.parse(event.newValue));
        } catch {
          setUser(null);
        }
      }
    };
    window.addEventListener("letsrento:session-refreshed", handleSessionRefreshed);
    window.addEventListener("letsrento:session-expired", handleSessionExpired);
    window.addEventListener("letsrento:phone-verification-required", handlePhoneVerificationRequired);
    window.addEventListener("storage", handleStorage);

    const restoreSession = async () => {
      const token = localStorage.getItem(SESSION_KEY);
      try {
        if (token) {
          const { user: account } = await getCurrentUser();
          if (!active) return;
          setUser(account);
          localStorage.setItem(USER_KEY, JSON.stringify(account));
        } else {
          const session = await refreshSession();
          if (!active) return;
          if (session.verificationRequired) {
            setPhoneVerification({ token: session.verificationToken, user: session.user });
            return;
          }
          localStorage.setItem(SESSION_KEY, session.token);
          localStorage.setItem(USER_KEY, JSON.stringify(session.user));
          setUser(session.user);
        }
      } catch (error) {
        if (!active) return;
        if (error.response?.data?.verificationRequired && error.response.data.verificationToken) {
          localStorage.removeItem(SESSION_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
          setPhoneVerification({
            token: error.response.data.verificationToken,
            user: error.response.data.user || null,
          });
          return;
        }
        if ([401, 403].includes(error.response?.status) &&
            localStorage.getItem(SESSION_KEY) === token) {
          localStorage.removeItem(SESSION_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
          setPhoneVerification(null);
          setGoogleRegistration(null);
        } else {
          try {
            setUser(JSON.parse(localStorage.getItem(USER_KEY) || "null"));
          } catch {
            localStorage.removeItem(USER_KEY);
            setUser(null);
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    restoreSession();
    return () => {
      active = false;
      window.removeEventListener("letsrento:session-refreshed", handleSessionRefreshed);
      window.removeEventListener("letsrento:session-expired", handleSessionExpired);
      window.removeEventListener("letsrento:phone-verification-required", handlePhoneVerificationRequired);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const signIn = useCallback((account, token) => {
    localStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(account));
    setUser(account);
    setPhoneVerification(null);
    setGoogleRegistration(null);
  }, []);
  const beginPhoneVerification = useCallback((token, account) => {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
    setPhoneVerification(token ? { token, user: account || null } : null);
    setGoogleRegistration(null);
  }, []);
  const beginGoogleRegistration = useCallback((token, account) => {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
    setPhoneVerification(null);
    setGoogleRegistration(token ? { token, user: account || null } : null);
  }, []);
  const updateUser = useCallback((account) => { localStorage.setItem(USER_KEY, JSON.stringify(account)); setUser(account); }, []);
  const signOut = useCallback(async () => {
    try { await disablePushNotifications(user?.id, true); } catch { /* Still allow sign out offline. */ }
    try { await logoutUser(); } catch { /* Clear local session even if server is unavailable. */ }
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
    setPhoneVerification(null);
    setGoogleRegistration(null);
  }, [user?.id]);
  const value = useMemo(() => ({
    user, phoneVerification, googleRegistration, isLoading, signIn, beginPhoneVerification, beginGoogleRegistration, updateUser, signOut,
  }), [user, phoneVerification, googleRegistration, isLoading, signIn, beginPhoneVerification, beginGoogleRegistration, updateUser, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
export const useAuth = () => useContext(AuthContext);
