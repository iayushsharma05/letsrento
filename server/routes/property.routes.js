const router = require("express").Router();
const multer = require("multer");
const { v2: cloudinary } = require("cloudinary");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const cloudinaryUploadError = require("../utils/cloudinaryUploadError");
const {
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
  archiveProperty,
  repostProperty,
  addOfflinePgBooking,
  getPgRoomInventory,
  cancelOfflinePgBooking,
  setPgRoomBlocked,
  renamePgRoom,
  setPgBedBlocked,
  markPropertyBookedOffline,
  myProperties,
} = require("../controllers/property.controller");
const authenticate = require("../middleware/auth.middleware");
const {
  getPropertyRatings,
  upsertPropertyRating,
  deletePropertyRating,
} = require("../controllers/rating.controller");
const {
  getSavedIds,
  listSavedProperties,
  toggleSavedProperty,
} = require("../controllers/savedProperty.controller");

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
router.get("/saved/ids", authenticate, getSavedIds);
router.get("/saved/list", authenticate, listSavedProperties);
router.get("/:id/rooms", authenticate, getPgRoomInventory);
router.get("/:id/ratings", identifyViewer, getPropertyRatings);
router.post("/:id/ratings", authenticate, upsertPropertyRating);
router.delete("/:id/ratings/me", authenticate, deletePropertyRating);
router.post("/:id/like", authenticate, toggleSavedProperty);
router.get("/:id", identifyViewer, getProperty);
router.post("/:id/archive", authenticate, archiveProperty);
router.post("/:id/repost", authenticate, repostProperty);
router.post("/:id/offline-bookings", authenticate, addOfflinePgBooking);
router.delete("/:id/offline-bookings/:bookingId", authenticate, cancelOfflinePgBooking);
router.patch("/:id/rooms/rename", authenticate, renamePgRoom);
router.patch("/:id/rooms/:roomNumber/blocked", authenticate, setPgRoomBlocked);
router.patch("/:id/rooms/:roomNumber/beds/:bedNumber/blocked", authenticate, setPgBedBlocked);
router.post("/:id/book-offline", authenticate, markPropertyBookedOffline);
cloudinary.config(cloudinaryConfig);
const storage = new CloudinaryStorage({ cloudinary, params: { folder: "letsrento/properties", allowed_formats: ["jpg", "jpeg", "png", "webp"] } });
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 25 },
  fileFilter: (_req, file, cb) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("Choose JPG, PNG or WebP photos."));
    }
    return cb(null, true);
  },
});
const uploadPropertyFiles = (req, res, next, requirePropertyPhoto = false) => {
  upload.fields([{ name: "images", maxCount: 5 }, { name: "roomPhotos", maxCount: 20 }])(req, res, (error) => {
    if (error) {
      const uploadError = cloudinaryUploadError(error);
      return res.status(uploadError.status).json({ success: false, message: uploadError.message });
    }
    if (requirePropertyPhoto && !req.files?.images?.length) {
      return res.status(400).json({ success: false, message: "Add at least one property photo." });
    }
    return next();
  });
};
const uploadImages = (req, res, next) => uploadPropertyFiles(req, res, next, true);
router.patch("/:id", authenticate, uploadPropertyFiles, updateProperty);
router.post("/", authenticate, requireCloudinaryConfig, uploadImages, createProperty);
module.exports = router;
