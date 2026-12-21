const webPush = require("./pushTransport");
const PushSubscription = require("../models/PushSubscription");

const { pushConfigured } = webPush;

const sendPushNotification = async ({ recipient, actor, property, type, title, body, messageId }) => {
  if (!pushConfigured) return;
  const subscriptions = await PushSubscription.find({ user: recipient }).lean();
  let url;
  if (type === "donation_received") {
    url = "/notifications";
  } else if (type === "property_booked" || type === "property_relisted") {
    url = `/properties/${encodeURIComponent(String(property))}`;
  } else {
    url = `/messages/chat?propertyId=${encodeURIComponent(String(property))}&participant=${encodeURIComponent(String(actor))}`;
  }

  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webPush.sendNotification({
        endpoint: subscription.endpoint,
        keys: subscription.keys,
      }, JSON.stringify({ title, body, url, type, messageId }), { urgency: "high", TTL: 3600, timeout: 10000 });
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await PushSubscription.deleteOne({ _id: subscription._id });
        return;
      }
      console.error("Web push delivery failed:", error.message);
    }
  }));
};

module.exports = { sendPushNotification, pushConfigured };
