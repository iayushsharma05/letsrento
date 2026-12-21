import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentUser, logoutUser, refreshSession } from "../services/authApi";

import { disablePushNotifications } from "../services/pushNotifications";

const AuthContext = createContext();
const SESSION_KEY = "letsrento_token";
const USER_KEY = "letsrento_user";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const handleSessionRefreshed = (event) => {
      if (active && event.detail?.user) setUser(event.detail.user);
    };
    const handleSessionExpired = () => {
      if (active) setUser(null);
    };
    const handleStorage = (event) => {
      if (!active) return;
      if (event.key === SESSION_KEY && event.newValue === null) {
        setUser(null);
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
          const { user: account, token: refreshedToken } = await refreshSession();
          if (!active) return;
          localStorage.setItem(SESSION_KEY, refreshedToken);
          localStorage.setItem(USER_KEY, JSON.stringify(account));
          setUser(account);
        }
      } catch (error) {
        if (!active) return;
        if ([401, 403].includes(error.response?.status) &&
            localStorage.getItem(SESSION_KEY) === token) {
          localStorage.removeItem(SESSION_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
        } else {
          try {
            const cachedUser = JSON.parse(localStorage.getItem(USER_KEY) || "null");
            if (cachedUser) setUser(cachedUser);
          } catch {
            localStorage.removeItem(USER_KEY);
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
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const signIn = useCallback((account, token) => {
    localStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(account));
    setUser(account);
  }, []);
  const updateUser = useCallback((account) => { localStorage.setItem(USER_KEY, JSON.stringify(account)); setUser(account); }, []);
  const signOut = useCallback(async () => {
    try { await disablePushNotifications(user?.id, true); } catch { /* Still allow sign out offline. */ }
    try { await logoutUser(); } catch { /* Clear local session even if server is unavailable. */ }
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, [user?.id]);
  const value = useMemo(() => ({ user, isLoading, signIn, updateUser, signOut }), [user, isLoading, signIn, updateUser, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
export const useAuth = () => useContext(AuthContext);
