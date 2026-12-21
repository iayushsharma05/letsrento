const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
const pushConfigured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

// Render initializes at startup. The serverless entry point initializes on first use.
let client;
function initialize() {
  if (!pushConfigured) return;
  client ??= import("web-push").then((webPush) => {
    webPush.setVapidDetails(
      VAPID_SUBJECT || "mailto:notifications@letsrento.com",
      VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY
    );
    return webPush;
  });
  return client;
}

async function sendNotification(subscription, payload, options) {
  const webPush = await initialize();
  return webPush.sendNotification(subscription, payload, options);
}

module.exports = { pushConfigured, initialize, sendNotification };
