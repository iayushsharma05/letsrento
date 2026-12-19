const app = require("../server/app");
const connectDB = require("../server/config/db");

module.exports = async function handler(req, res) {
  const requestUrl = new URL(req.url, "http://localhost");
  const apiPath = requestUrl.searchParams.get("__lr_path");
  if (apiPath !== null) {
    requestUrl.searchParams.delete("__lr_path");
    req.url = `/api/${apiPath}${requestUrl.search}`;
  }

  try {
    await connectDB();
  } catch (error) {
    console.error("MongoDB connection error:", error.message);
    return res.status(503).json({
      success: false,
      message: "The service is temporarily unavailable.",
    });
  }

  return app(req, res);
};
