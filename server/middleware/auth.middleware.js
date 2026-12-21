const jwt = require("jsonwebtoken");
const User = require("../models/User");

const authenticate = async (req, res, next) => {
  let payload;
  try {
    const token = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : req.cookies?.letsrento_session;
    if (!token) return res.status(401).json({ success: false, message: "Authentication is required." });
    if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, message: "Server authentication is not configured." });
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }

  try {
    const user = await User.findById(payload.userId).select("sessionVersion activeRole role").lean();
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
    }
    req.auth = { ...payload, activeRole: user.activeRole || user.role };
    return next();
  } catch (error) {
    console.error("Session validation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not validate your session." });
  }
};

module.exports = authenticate;
