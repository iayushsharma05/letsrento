const express = require("express");

const router = express.Router();
const multer = require("multer");
const { v2: cloudinary } = require("cloudinary");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const requireVerifiedMobile = require("../middleware/verifiedMobile.middleware");

const cloudinaryConfig = {
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_Key || process.env.CLOUDINARY_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET || process.env.CLOUDINARY_SECRET,
};
cloudinary.config(cloudinaryConfig);
const profilePictureStorage = new CloudinaryStorage({
  cloudinary,
  params: { folder: "letsrento/profiles", allowed_formats: ["jpg", "jpeg", "png", "webp"] },
});
const profilePictureUpload = multer({
  storage: profilePictureStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(new Error("Upload a JPG, PNG, or WebP image."));
    }
    return callback(null, true);
  },
});

const requireProfilePictureConfig = (_req, res, next) => {
  const missing = Object.entries(cloudinaryConfig).filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) {
    return res.status(500).json({ success: false, message: `Image storage is not configured. Missing: ${missing.join(", ")}.` });
  }
  return next();
};

const handleProfilePictureUpload = (req, res, next) => {
  profilePictureUpload.single("profilePicture")(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || "Profile picture upload failed." });
    return next();
  });
};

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
    updateProfile,
    updateProfilePicture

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
router.put("/profile/picture", authenticate, requireVerifiedMobile, requireProfilePictureConfig, handleProfilePictureUpload, updateProfilePicture);

module.exports = router;
