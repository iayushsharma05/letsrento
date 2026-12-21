const router = require("express").Router();
const { conversation, conversations, sendMessage } = require("../controllers/message.controller");
const authenticate = require("../middleware/auth.middleware");
router.get("/conversations", authenticate, conversations);
router.get("/:propertyId", authenticate, conversation);
router.post("/:propertyId", authenticate, sendMessage);
module.exports = router;
