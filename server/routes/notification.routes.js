const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const requireVerifiedMobile = require("../middleware/verifiedMobile.middleware");
const {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
  savePushSubscription,
  removePushSubscription,
} = require("../controllers/notification.controller");

router.use(authenticate, requireVerifiedMobile);
router.get("/unread-count", unreadCount);
router.get("/", listNotifications);
router.post("/push-subscriptions", savePushSubscription);
router.delete("/push-subscriptions", removePushSubscription);
router.patch("/read-all", markAllRead);
router.patch("/:id/read", markRead);

module.exports = router;
