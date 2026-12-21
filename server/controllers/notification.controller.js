const Notification = require("../models/Notification");
const Message = require("../models/Message");
const PushSubscription = require("../models/PushSubscription");
const { pushConfigured } = require("../services/push.service");

const listNotifications = async (req, res) => {
  try {
    const recipient = req.auth.userId;
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient })
        .populate("actor", "firstName lastName")
        .populate("property", "title")
        .sort({ createdAt: -1 })
        .limit(50),
      Notification.countDocuments({ recipient, readAt: { $exists: false } }),
    ]);
    return res.json({ success: true, notifications, unreadCount });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load notifications." });
  }
};

const unreadCount = async (req, res) => {
  try {
    const recipient = req.auth.userId;
    const [count, pending] = await Promise.all([
      Notification.countDocuments({ recipient, readAt: { $exists: false } }),
      Message.find({ recipient, deliveredAt: { $exists: false } }).select("_id").sort({ _id: -1 }).limit(100).lean(),
    ]);
    return res.json({ success: true, unreadCount: count, pendingDeliveryIds: pending.map((message) => message._id) });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load notification count." });
  }
};

const markRead = async (req, res) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.auth.userId },
      { $set: { readAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!notification) return res.status(404).json({ success: false, message: "Notification not found." });
    return res.json({ success: true, notification });
  } catch {
    return res.status(500).json({ success: false, message: "Could not update notification." });
  }
};

const markAllRead = async (req, res) => {
  try {
    await Notification.updateMany(
      { recipient: req.auth.userId, readAt: { $exists: false } },
      { $set: { readAt: new Date() } }
    );
    return res.json({ success: true, message: "All notifications marked as read." });
  } catch {
    return res.status(500).json({ success: false, message: "Could not update notifications." });
  }
};

const clearNotifications = async (req, res) => {
  try {
    const result = await Notification.deleteMany({ recipient: req.auth.userId });
    return res.json({
      success: true,
      deletedCount: result.deletedCount || 0,
      message: "Your notifications were cleared.",
    });
  } catch (error) {
    console.error("Notification clear failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not clear your notifications." });
  }
};

const savePushSubscription = async (req, res) => {
  if (!pushConfigured) return res.status(503).json({ success: false, message: "Push notifications are not configured on the server." });
  const { endpoint, keys, expirationTime } = req.body;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ success: false, message: "A valid browser push subscription is required." });
  }
  try {
    await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        $set: {
          user: req.auth.userId,
          endpoint,
          keys: { p256dh: keys.p256dh, auth: keys.auth },
          expirationTime: Number.isFinite(expirationTime) ? expirationTime : null,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );
    return res.json({ success: true, message: "Push notifications enabled for this device." });
  } catch (error) {
    console.error("Push subscription save failed:", error);
    return res.status(500).json({ success: false, message: "Could not enable push notifications." });
  }
};

const removePushSubscription = async (req, res) => {
  const { endpoint } = req.body;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
    return res.status(400).json({ success: false, message: "A valid browser push subscription is required." });
  }
  try {
    await PushSubscription.deleteOne({ user: req.auth.userId, endpoint });
    return res.json({ success: true, message: "Push notifications disabled for this device." });
  } catch (error) {
    console.error("Push subscription removal failed:", error);
    return res.status(500).json({ success: false, message: "Could not disable push notifications." });
  }
};

module.exports = {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
  clearNotifications,
  savePushSubscription,
  removePushSubscription,
};
