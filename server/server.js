const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const loadDevelopmentPushKeys = require("./config/developmentPush");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes("replace-with")) {
  console.error("JWT_SECRET must be configured with a secure random value.");
  process.exit(1);
}
if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.includes("replace-with")) {
  console.error("JWT_REFRESH_SECRET must be configured with a secure random value.");
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

async function start() {
  if (!require("./services/messageEncryption").messageEncryptionConfigured()) {
    console.warn("Chat sending disabled. Set MESSAGE_ENCRYPTION_KEY to a 64-character hex key.");
  }
  await loadDevelopmentPushKeys();
  // Load the app only after the local keys are available.
  await require("./services/pushTransport").initialize();
  const app = require("./app");
  const connectDB = require("./config/db");
  await connectDB();
  app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
