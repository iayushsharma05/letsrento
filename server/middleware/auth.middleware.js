const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { createPhoneVerificationToken } = require("../services/phoneVerification.service");
const { hasValidCsrfToken } = require("../services/csrf.service");

const authenticate = async (req, res, next) => {
  let payload;
  try {
    const hasBearer = req.headers.authorization?.startsWith("Bearer ");
    const token = hasBearer
      ? req.headers.authorization.slice(7)
      : req.cookies?.letsrento_session;
    if (!token) return res.status(401).json({ success: false, message: "Authentication is required." });
    if (!hasBearer && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !hasValidCsrfToken(req)) {
      return res.status(403).json({ success: false, message: "The request could not be verified." });
    }
    if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, message: "Server authentication is not configured." });
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }
  if (payload.type) {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }

  try {
    const user = await User.findById(payload.userId)
      .select("sessionVersion activeRole role isPhoneVerified phoneVerificationDeferred firstName lastName email phone mobile")
      .lean();
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
    }
    if (user.role !== "admin" && user.isPhoneVerified !== true && user.phoneVerificationDeferred !== true) {
      const verificationToken = createPhoneVerificationToken(user);
      return res.status(403).json({
        success: false,
        verificationRequired: true,
        verificationToken,
        user: {
          id: user._id,
          firstName: user.firstName || "",
          lastName: user.lastName || "",
          phone: user.phone || user.mobile || "",
        },
        message: "Verify your mobile number to continue.",
      });
    }
    req.auth = { ...payload, activeRole: user.activeRole || user.role };
    return next();
  } catch (error) {
    console.error("Session validation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not validate your session." });
  }
};

module.exports = authenticate;
