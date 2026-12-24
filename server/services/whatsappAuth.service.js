const { createHash, createHmac, randomBytes } = require("crypto");
const EmailOtpRateLimit = require("../models/EmailOtpRateLimit");

const secret = () => {
  const value = String(process.env.OTP_HMAC_SECRET || "");
  if (Buffer.byteLength(value, "utf8") < 32) {
    const error = new Error("OTP_HMAC_SECRET must contain at least 32 bytes.");
    error.name = "OtpConfigurationError";
    throw error;
  }
  return value;
};

const createChallengeToken = () => randomBytes(32).toString("base64url");
const hashToken = (token) => createHash("sha256").update(String(token)).digest("hex");
const createRateLimitKey = (scope, value) => createHmac("sha256", secret())
  .update(`rate-limit\n${scope}\n${String(value)}`)
  .digest("hex");

const consumeRateLimit = async ({ scope, value, limit, windowMs }) => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + windowMs);
  const expired = { $lte: [{ $ifNull: ["$expiresAt", now] }, now] };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const rateLimit = await EmailOtpRateLimit.findOneAndUpdate(
        { _id: createRateLimitKey(scope, value) },
        [{
          $set: {
            count: {
              $cond: [
                expired,
                1,
                { $add: [{ $ifNull: ["$count", 0] }, 1] },
              ],
            },
            expiresAt: { $cond: [expired, expiresAt, "$expiresAt"] },
          },
        }],
        { upsert: true, updatePipeline: true, returnDocument: "after" }
      );
      return rateLimit.count <= limit;
    } catch (error) {
      if (error?.code !== 11000 || attempt === 1) throw error;
    }
  }
  return false;
};

const enforceWhatsAppSendLimits = async (phone, ip) => {
  const phoneAllowed = await consumeRateLimit({
    scope: "whatsapp-phone-send",
    value: phone,
    limit: 5,
    windowMs: 60 * 60 * 1000,
  });
  if (!phoneAllowed) return false;
  return consumeRateLimit({
    scope: "whatsapp-ip-send",
    value: ip || "unknown",
    limit: 20,
    windowMs: 60 * 60 * 1000,
  });
};

const enforceWhatsAppVerifyLimits = async (phone, ip) => {
  const phoneAllowed = await consumeRateLimit({
    scope: "whatsapp-phone-verify",
    value: phone,
    limit: 10,
    windowMs: 60 * 60 * 1000,
  });
  if (!phoneAllowed) return false;
  return consumeRateLimit({
    scope: "whatsapp-ip-verify",
    value: ip || "unknown",
    limit: 30,
    windowMs: 60 * 60 * 1000,
  });
};

module.exports = {
  createChallengeToken,
  hashToken,
  enforceWhatsAppSendLimits,
  enforceWhatsAppVerifyLimits,
};
