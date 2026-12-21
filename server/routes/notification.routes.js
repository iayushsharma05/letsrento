const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
  clearNotifications,
  savePushSubscription,
  removePushSubscription,
} = require("../controllers/notification.controller");

const { streamUpdates } = require("../services/live.service");
const { pushConfigured } = require("../services/push.service");

router.use(authenticate);
router.get("/events", streamUpdates);
router.get("/push-key", (_req, res) => {
  if (!pushConfigured) return res.status(503).json({ message: "This server needs Web Push keys before it can send alerts." });
  return res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});
router.get("/unread-count", unreadCount);
router.get("/", listNotifications);
router.post("/push-subscriptions", savePushSubscription);
router.delete("/push-subscriptions", removePushSubscription);
router.patch("/read-all", markAllRead);
router.delete("/", clearNotifications);
router.patch("/:id/read", markRead);

module.exports = router;
