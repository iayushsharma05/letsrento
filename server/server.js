require("dotenv").config({ path: `${__dirname}/.env` });
require("./config/developmentPush")();

const app = require("./app");
const connectDB = require("./config/db");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes("replace-with")) {
  console.error("JWT_SECRET must be configured with a secure random value.");
  process.exit(1);
}
if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.includes("replace-with")) {
  console.error("JWT_REFRESH_SECRET must be configured with a secure random value.");
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

connectDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("❌ MongoDB Connection Error");
    console.error(error.message);
    process.exit(1);
});
