import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentUser, logoutUser } from "../services/authApi";

const AuthContext = createContext();
const SESSION_KEY = "letsrento_token";
const USER_KEY = "letsrento_user";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const restoreSession = async () => {
      const token = localStorage.getItem(SESSION_KEY);
      if (!token) return setIsLoading(false);
      try {
        const { user: account } = await getCurrentUser();
        setUser(account);
        localStorage.setItem(USER_KEY, JSON.stringify(account));
      } catch {
        localStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(USER_KEY);
      } finally { setIsLoading(false); }
    };
    restoreSession();
  }, []);

  const signIn = (account, token) => {
    localStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(account));
    setUser(account);
  };
  const updateUser = (account) => { localStorage.setItem(USER_KEY, JSON.stringify(account)); setUser(account); };
  const signOut = async () => {
    try { await logoutUser(); } catch { /* Clear local session even if server is unavailable. */ }
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  };
  const value = useMemo(() => ({ user, isLoading, signIn, updateUser, signOut }), [user, isLoading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
export const useAuth = () => useContext(AuthContext);
