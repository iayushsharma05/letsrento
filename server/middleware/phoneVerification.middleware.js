const jwt = require("jsonwebtoken");
const User = require("../models/User");

const authenticatePhoneVerification = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : "";
  if (!token || !process.env.JWT_SECRET) {
    return res.status(401).json({ success: false, message: "Phone verification session is required." });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, message: "Phone verification session has expired. Sign in again." });
  }
  if (payload.type !== "phone_verification" || !payload.jti) {
    return res.status(401).json({ success: false, message: "Phone verification session is invalid." });
  }

  try {
    const user = await User.findById(payload.userId).select("sessionVersion isPhoneVerified role").lean();
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "Phone verification session has expired. Sign in again." });
    }
    if (user.isPhoneVerified) {
      return res.status(409).json({ success: false, message: "This account's mobile number is already verified." });
    }
    req.phoneVerification = { ...payload, userId: String(user._id) };
    return next();
  } catch (error) {
    console.error("Phone verification session validation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not validate phone verification." });
  }
};

module.exports = authenticatePhoneVerification;
