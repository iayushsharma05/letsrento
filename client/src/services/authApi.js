import api, { refreshSessionAcrossTabs } from "./api";

export const signupUser = async (userData) => (await api.post("/auth/signup", userData)).data;
export const completeRegistration = async (data) => (await api.post("/auth/complete-registration", data)).data;
export const loginUser = async (credentials) => (await api.post("/auth/login", credentials)).data;
export const selectUserRole = async (role) => (await api.patch("/auth/role", { role })).data;
export const requestPasswordOtp = async (phone) => (await api.post("/auth/forgot-password", { phone })).data;
export const verifyPasswordResetOtp = async (challengeToken, otp) =>
  (await api.post("/auth/verify-reset-otp", { challengeToken, otp })).data;
export const resetPassword = async (data) => (await api.post("/auth/reset-password", data)).data;
export const logoutUser = async () => (await api.post("/auth/logout")).data;
export const getCurrentUser = async () => (await api.get("/auth/me")).data;
export const getPhoneVerificationSession = async () => {
  try {
    const { data } = await api.post("/auth/onboarding/phone-verification", {});
    return { verificationToken: data.verificationToken };
  } catch (error) {
    const verification = error.response?.data;
    if (error.response?.status === 403 && verification?.verificationRequired && verification.verificationToken) {
      return {
        verificationToken: verification.verificationToken,
      };
    }
    throw error;
  }
};
export const refreshSession = async () => refreshSessionAcrossTabs(null);
export const switchAccount = async (role) => (await api.post("/auth/switch-account", { role })).data;
export const updateProfile = async (profile) => (await api.patch("/auth/profile", profile)).data;
export const updateProfilePicture = async (file) => {
  const formData = new FormData();
  formData.append("profilePicture", file);
  return (await api.put("/auth/profile/picture", formData, { headers: { "Content-Type": "multipart/form-data" } })).data;
};
export const googleSignIn = async (credential) => (await api.post("/auth/google", { credential })).data;
export const sendPhoneOtp = async (phone, purpose, details = {}) => {
  const { verificationToken, ...requestDetails } = details;
  return (await api.post("/auth/send-whatsapp-otp", { phone, purpose, ...requestDetails }, {
    ...(verificationToken ? { _authToken: verificationToken } : {}),
  })).data;
};
export const sendWhatsAppOtp = sendPhoneOtp;
export const verifyWhatsAppOtp = async (challengeToken, otp, purpose, verificationToken) =>
  (await api.post("/auth/verify-whatsapp-otp", { challengeToken, otp, purpose }, {
    ...(verificationToken ? { _authToken: verificationToken } : {}),
  })).data;
export const resendWhatsAppOtp = async (challengeToken, purpose, verificationToken) =>
  (await api.post("/auth/resend-whatsapp-otp", { challengeToken, purpose }, {
    ...(verificationToken ? { _authToken: verificationToken } : {}),
  })).data;
export const startPhoneChange = async (phone, credentials = {}) =>
  (await api.post("/auth/change-phone", { phone, ...credentials })).data;
export const logoutAllSessions = async () => (await api.post("/auth/logout-all")).data;
export const changePassword = async (data) => (await api.post("/auth/change-password", data)).data;
