import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

let refreshRequest;

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("letsrento_token");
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
      const baseURL = api.defaults.baseURL.replace(/\/+$/, "");
      refreshRequest = axios.post(`${baseURL}/auth/refresh`, {}, { withCredentials: true })
        .then(({ data }) => {
          if (!data.token) throw new Error("Session refresh did not return an access token.");
          localStorage.setItem("letsrento_token", data.token);
          localStorage.setItem("letsrento_user", JSON.stringify(data.user));
          window.dispatchEvent(new CustomEvent("letsrento:session-refreshed", { detail: { user: data.user } }));
          return data.token;
        })
        .catch((refreshError) => {
          if ([401, 403].includes(refreshError.response?.status)) {
            localStorage.removeItem("letsrento_token");
            localStorage.removeItem("letsrento_user");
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
