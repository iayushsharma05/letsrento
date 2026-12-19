const Notification = require("../models/Notification");

const notifyUser = async ({ recipient, actor, property, type, text }) => {
  try {
    await Notification.create({ recipient, actor, property, type, text });
    return true;
  } catch (error) {
    console.error("Notification creation failed:", error.message);
    return false;
  }
};

module.exports = notifyUser;
