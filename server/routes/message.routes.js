const router = require("express").Router();
const { conversation, conversations, sendMessage, readConversation, acknowledgeDelivery } = require("../controllers/message.controller");
const authenticate = require("../middleware/auth.middleware");
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/conversations", authenticate, conversations);
router.patch("/delivered", authenticate, acknowledgeDelivery);
router.get("/:propertyId", authenticate, conversation);
router.patch("/:propertyId/read", authenticate, readConversation);
router.post("/:propertyId", authenticate, sendMessage);
module.exports = router;
