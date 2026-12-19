const router = require("express").Router();
const { conversation, conversations, sendMessage } = require("../controllers/message.controller");
const authenticate = require("../middleware/auth.middleware");
const requireVerifiedMobile = require("../middleware/verifiedMobile.middleware");
router.get("/conversations", authenticate, requireVerifiedMobile, conversations);
router.get("/:propertyId", authenticate, requireVerifiedMobile, conversation);
router.post("/:propertyId", authenticate, requireVerifiedMobile, sendMessage);
module.exports = router;
