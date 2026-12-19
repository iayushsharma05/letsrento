const jwt = require("jsonwebtoken");

const authenticate = (req, res, next) => {
  try {
    const token = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : req.cookies?.letsrento_session;
    if (!token) return res.status(401).json({ success: false, message: "Authentication is required." });
    if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, message: "Server authentication is not configured." });
    req.auth = jwt.verify(token, process.env.JWT_SECRET);
    return next();
  } catch (error) {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }
};

module.exports = authenticate;
