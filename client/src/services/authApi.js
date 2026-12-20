import api from "./api";

export const signupUser = async (userData) => {
  const response = await api.post("/auth/signup", userData);
  return response.data;
};

export const loginUser = async (credentials) => (await api.post("/auth/login", credentials)).data;
export const selectUserRole = async (role) => (await api.patch("/auth/role", { role })).data;
export const requestPasswordOtp = async (email) => (await api.post("/auth/forgot-password", { email })).data;
export const resetPassword = async (data) => (await api.post("/auth/reset-password", data)).data;
export const logoutUser = async () => (await api.post("/auth/logout")).data;
export const getCurrentUser = async () => (await api.get("/auth/me")).data;
export const refreshSession = async () => (await api.post("/auth/refresh")).data;
export const sendMobileOtp = async (mobile) => (await api.post("/auth/otp/send", { mobile })).data;
export const verifyMobileOtp = async (mobile, otp) => (await api.post("/auth/otp/verify", { mobile, otp })).data;
export const switchAccount = async (role) => (await api.post("/auth/switch-account", { role })).data;
export const updateProfile = async (profile) => (await api.patch("/auth/profile", profile)).data;
export const updateProfilePicture = async (file) => {
  const formData = new FormData();
  formData.append("profilePicture", file);
  return (await api.put("/auth/profile/picture", formData, { headers: { "Content-Type": "multipart/form-data" } })).data;
};
export const googleSignIn = async (credential) => (await api.post("/auth/google", { credential })).data;
export const sendVerificationOtp = async (verificationToken, mobile) =>
  (await api.post("/auth/verification/otp/send", { verificationToken, mobile })).data;
export const verifyAuthOtp = async (verificationToken, otp) =>
  (await api.post("/auth/verification/otp/verify", { verificationToken, otp })).data;
