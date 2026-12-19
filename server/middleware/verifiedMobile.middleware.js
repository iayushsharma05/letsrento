const User = require("../models/User");

const requireVerifiedMobile = async (req, res, next) => {
  try {
    const user = await User.findById(req.auth.userId).select("mobileVerified");
    if (!user) return res.status(401).json({ success: false, message: "Your account could not be found." });
    if (!user.mobileVerified) {
      return res.status(403).json({
        success: false,
        verificationRequired: true,
        message: "Verify your mobile number before using this feature.",
      });
    }
    return next();
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not verify your account status." });
  }
};

module.exports = requireVerifiedMobile;
