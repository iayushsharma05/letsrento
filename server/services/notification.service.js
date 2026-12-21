const Notification = require("../models/Notification");
const { sendPushNotification } = require("./push.service");
const { publishUpdate } = require("./live.service");

const notifyUser = async ({ recipient, actor, property, type, text }) => {
  let saved = false;
  try {
    await Notification.create({ recipient, actor, property, type, text });
    saved = true;
  } catch (error) {
    console.error("Notification creation failed:", error.message);
  }

  publishUpdate(recipient, type);
  // The Express server can deliver web push independently of the sender's response.
  sendPushNotification({
    recipient, actor, property, type,
    title: type === "message_received" ? "New LetsRento message" : "LetsRento update",
    body: text,
  }).catch((error) => console.error("Web push delivery failed:", error.message));
  return saved;
};

module.exports = notifyUser;
