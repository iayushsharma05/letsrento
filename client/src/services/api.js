import axios from "axios";

const TOKEN_KEY = "letsrento_token";
const USER_KEY = "letsrento_user";
const REFRESH_LOCK_NAME = "letsrento-session-refresh";

const configuredUrl = import.meta.env.VITE_API_URL || "/api";
// Use the Vercel rewrite so browsers treat refresh cookies as first-party.
const useProxy = import.meta.env.PROD &&
  /^https:\/\/letsrento-backend\.onrender\.com\/api\/?$/.test(configuredUrl);
const api = axios.create({
  baseURL: useProxy ? "/api" : configuredUrl,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

let refreshRequest;

export const refreshSessionAcrossTabs = async (failedAccessToken) => {
  const refresh = async () => {
    const currentToken = localStorage.getItem(TOKEN_KEY);
    if (currentToken && currentToken !== failedAccessToken) {
      let user = null;
      try {
        user = JSON.parse(localStorage.getItem(USER_KEY) || "null");
      } catch {
        localStorage.removeItem(USER_KEY);
      }
      return { token: currentToken, user };
    }

    const baseURL = api.defaults.baseURL.replace(/\/+$/, "");
    const { data } = await axios.post(`${baseURL}/auth/refresh`, {}, { withCredentials: true });
    if (!data.token) throw new Error("Session refresh did not return an access token.");
    if (localStorage.getItem(TOKEN_KEY) !== currentToken) {
      throw new Error("Session changed during refresh.");
    }
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    window.dispatchEvent(new CustomEvent("letsrento:session-refreshed", { detail: { user: data.user } }));
    return { token: data.token, user: data.user };
  };

  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(REFRESH_LOCK_NAME, refresh);
  }
  return refresh();
};

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  config._sessionToken = token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use((response) => response, async (error) => {
  const originalRequest = error.config;
  const requestUrl = originalRequest?.url || "";
  const isAuthFlow = /\/auth\/(login|google|refresh|verification\/|otp\/)/.test(requestUrl);
  if (error.response?.status !== 401 || !originalRequest || originalRequest._retry || isAuthFlow) {
    return Promise.reject(error);
  }

  originalRequest._retry = true;
  try {
    if (!refreshRequest) {
      refreshRequest = refreshSessionAcrossTabs(originalRequest._sessionToken)
        .then(({ token }) => token)
        .catch((refreshError) => {
          if ([401, 403].includes(refreshError.response?.status) &&
              localStorage.getItem(TOKEN_KEY) === originalRequest._sessionToken) {
            localStorage.removeItem(TOKEN_KEY);
            localStorage.removeItem(USER_KEY);
            window.dispatchEvent(new Event("letsrento:session-expired"));
          }
          throw refreshError;
        })
        .finally(() => {
          refreshRequest = null;
        });
    }

    const token = await refreshRequest;
    originalRequest.headers = originalRequest.headers || {};
    originalRequest.headers.Authorization = `Bearer ${token}`;
    return api(originalRequest);
  } catch (refreshError) {
    return Promise.reject([401, 403].includes(refreshError.response?.status) ? error : refreshError);
  }
});

export default api;
