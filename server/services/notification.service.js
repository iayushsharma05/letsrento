const Notification = require("../models/Notification");
const { sendPushNotification } = require("./push.service");

const notifyUser = async ({ recipient, actor, property, type, text }) => {
  let notification;
  try {
    notification = await Notification.create({ recipient, actor, property, type, text });
  } catch (error) {
    console.error("Notification creation failed:", error.message);
    return false;
  }

  try {
    await sendPushNotification({
      recipient,
      actor,
      property,
      type,
      title: type === "message_received" ? "New LetsRento message" : "LetsRento update",
      body: text,
    });
  } catch (error) {
    console.error("Web push delivery failed:", error.message);
  }
  return Boolean(notification);
};

module.exports = notifyUser;
