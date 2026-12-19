const express = require("express");

const router = express.Router();
const requireVerifiedMobile = require("../middleware/verifiedMobile.middleware");

router.get("/config", (_req, res) => {
  res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || "" });
});

const {

    signup,
    login,
    logout,
    getCurrentUser,
    authenticate,
    selectRole,
    sendResetOtp,
    resetPassword,
    googleSignIn,
    sendVerificationOtp,
    verifyAuthOtp,
    switchAccount,
    refreshSession,
    updateProfile

} = require("../controllers/auth.controller");

router.post("/signup", signup);
router.post("/login", login);
router.post("/logout", logout);
router.get("/me", authenticate, requireVerifiedMobile, getCurrentUser);
router.patch("/role", authenticate, requireVerifiedMobile, selectRole);
router.post("/forgot-password", sendResetOtp);
router.post("/reset-password", resetPassword);
router.post("/google", googleSignIn);
router.post("/verification/otp/send", sendVerificationOtp);
router.post("/verification/otp/verify", verifyAuthOtp);
router.post("/switch-account", authenticate, requireVerifiedMobile, switchAccount);
router.post("/refresh", refreshSession);
router.patch("/profile", authenticate, requireVerifiedMobile, updateProfile);

module.exports = router;
