const Notification = require("../models/Notification");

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
    const count = await Notification.countDocuments({ recipient: req.auth.userId, readAt: { $exists: false } });
    return res.json({ success: true, unreadCount: count });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load notification count." });
  }
};

const markRead = async (req, res) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.auth.userId },
      { $set: { readAt: new Date() } },
      { new: true }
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

module.exports = { listNotifications, unreadCount, markRead, markAllRead };
