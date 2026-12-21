import api, { refreshSessionAcrossTabs } from "./api";

export const signupUser = async (userData) => (await api.post("/auth/send-email-otp", userData)).data;
export const sendEmailOtp = async (userData) => (await api.post("/auth/send-email-otp", userData)).data;
export const verifyEmailOtp = async (challengeToken, otp) =>
  (await api.post("/auth/verify-email-otp", { challengeToken, otp })).data;
export const resendEmailOtp = async (challengeToken, purpose = "registration") =>
  (await api.post("/auth/resend-email-otp", { challengeToken, purpose })).data;

export const loginUser = async (credentials) => (await api.post("/auth/login", credentials)).data;
export const selectUserRole = async (role) => (await api.patch("/auth/role", { role })).data;
export const requestPasswordOtp = async (email) => (await api.post("/auth/forgot-password", { email })).data;
export const verifyPasswordResetOtp = async (challengeToken, otp) =>
  (await api.post("/auth/verify-reset-otp", { challengeToken, otp })).data;
export const resetPassword = async (data) => (await api.post("/auth/reset-password", data)).data;
export const logoutUser = async () => (await api.post("/auth/logout")).data;
export const getCurrentUser = async () => (await api.get("/auth/me")).data;
export const refreshSession = async () => refreshSessionAcrossTabs(null);
export const switchAccount = async (role) => (await api.post("/auth/switch-account", { role })).data;
export const updateProfile = async (profile) => (await api.patch("/auth/profile", profile)).data;
export const updateProfilePicture = async (file) => {
  const formData = new FormData();
  formData.append("profilePicture", file);
  return (await api.put("/auth/profile/picture", formData, { headers: { "Content-Type": "multipart/form-data" } })).data;
};
export const googleSignIn = async (credential) => (await api.post("/auth/google", { credential })).data;
