const router = require("express").Router();
const multer = require("multer");
const {
  conversation,
  conversations,
  sendMessage,
  readConversation,
  acknowledgeDelivery,
  getMessageImage,
} = require("../controllers/message.controller");
const authenticate = require("../middleware/auth.middleware");
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(new Error("Choose JPEG, PNG, or WebP images."));
    }
    return callback(null, true);
  },
});
const parseChatImages = (req, res, next) => imageUpload.array("images", 4)(req, res, (error) => {
  if (!error) return next();
  const tooLarge = ["LIMIT_FILE_SIZE", "LIMIT_FILE_COUNT", "LIMIT_UNEXPECTED_FILE"].includes(error.code);
  return res.status(tooLarge ? 413 : 400).json({
    success: false,
    message: tooLarge
      ? "Attach up to four images, each no larger than 3 MB."
      : error.message || "Could not read the attached images.",
  });
});
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/conversations", authenticate, conversations);
router.patch("/delivered", authenticate, acknowledgeDelivery);
router.get("/:propertyId/images/:messageId/:attachmentIndex", authenticate, getMessageImage);
router.get("/:propertyId", authenticate, conversation);
router.patch("/:propertyId/read", authenticate, readConversation);
router.post("/:propertyId", authenticate, parseChatImages, sendMessage);
module.exports = router;
