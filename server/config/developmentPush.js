const fs = require("node:fs");
const path = require("node:path");
const dotenv = require("dotenv");

// A browser subscription is tied to the server key, so keep it across restarts.
const loadDevelopmentPushKeys = async (env = process.env, file = path.join(__dirname, "../.env.push.local")) => {
  if (env.NODE_ENV !== "development" || env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) return;

  try {
    if (!fs.existsSync(file)) {
      const { generateVAPIDKeys } = await import("web-push");
      const { publicKey, privateKey } = generateVAPIDKeys();
      fs.writeFileSync(file, `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`, {
        flag: "wx",
        mode: 0o600,
      });
    }
    const keys = dotenv.parse(fs.readFileSync(file));
    if (!keys.VAPID_PUBLIC_KEY || !keys.VAPID_PRIVATE_KEY) {
      console.warn("Local Web Push needs both keys in server/.env.push.local.");
      return;
    }
    env.VAPID_PUBLIC_KEY = keys.VAPID_PUBLIC_KEY;
    env.VAPID_PRIVATE_KEY = keys.VAPID_PRIVATE_KEY;
  } catch (error) {
    console.warn("Could not load local Web Push keys:", error.code);
  }
};

module.exports = loadDevelopmentPushKeys;
