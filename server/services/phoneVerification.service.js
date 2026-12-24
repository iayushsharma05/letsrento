const jwt = require("jsonwebtoken");
const { randomUUID } = require("crypto");

const verificationTokenLifetimeSeconds = 10 * 60;

const createPhoneVerificationToken = (user) => {
  if (!process.env.JWT_SECRET) throw new Error("Token secrets are not configured.");
  return jwt.sign(
    {
      userId: user._id.toString(),
      sessionVersion: Number(user.sessionVersion || 0),
      type: "phone_verification",
      jti: randomUUID(),
    },
    process.env.JWT_SECRET,
    { expiresIn: verificationTokenLifetimeSeconds }
  );
};

module.exports = { createPhoneVerificationToken, verificationTokenLifetimeSeconds };
