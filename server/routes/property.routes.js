const router = require("express").Router();
const multer = require("multer");
const { v2: cloudinary } = require("cloudinary");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const {
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
  repostProperty,
  markPropertyBookedOffline,
  myProperties,
} = require("../controllers/property.controller");
const authenticate = require("../middleware/auth.middleware");

const cloudinaryConfig = {
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_Key || process.env.CLOUDINARY_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET || process.env.CLOUDINARY_SECRET,
};

const requireCloudinaryConfig = (req, res, next) => {
  const missing = Object.entries(cloudinaryConfig)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length) {
    return res.status(500).json({
      success: false,
      message: `Cloudinary is not configured. Missing: ${missing.join(", ")}.`,
    });
  }
  return next();
};

// Guests can browse. Use the current database role after an account switch.
const identifyViewer = (req, res, next) =>
  req.headers.authorization || req.cookies?.letsrento_session ? authenticate(req, res, next) : next();

router.get("/", identifyViewer, listProperties);
router.get("/mine", authenticate, myProperties);
router.get("/:id", identifyViewer, getProperty);
router.patch("/:id", authenticate, updateProperty);
router.post("/:id/repost", authenticate, repostProperty);
router.post("/:id/book-offline", authenticate, markPropertyBookedOffline);
cloudinary.config(cloudinaryConfig);
const storage = new CloudinaryStorage({ cloudinary, params: { folder: "letsrento/properties", allowed_formats: ["jpg", "jpeg", "png", "webp"] } });
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("Choose JPG, PNG or WebP photos."));
    }
    return cb(null, true);
  },
});
const uploadImages = (req, res, next) => {
  upload.array("images", 5)(req, res, (error) => {
    if (error) {
      const message = error.code === "LIMIT_FILE_SIZE" ? "Each photo must be under 5 MB."
        : error.code === "LIMIT_UNEXPECTED_FILE" ? "Choose up to five property photos."
          : error.message || "Could not upload your photos. Please try again.";
      return res.status(400).json({ success: false, message });
    }
    if (!req.files?.length) return res.status(400).json({ success: false, message: "Add at least one property photo." });
    return next();
  });
};
router.post("/", authenticate, requireCloudinaryConfig, uploadImages, createProperty);
module.exports = router;
