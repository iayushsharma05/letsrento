const { timingSafeEqual } = require("crypto");

const hasValidCsrfToken = (req) => {
  const cookieToken = String(req.cookies?.letsrento_csrf || "");
  const headerToken = String(req.get("x-csrf-token") || "");
  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length) return false;
  return timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken));
};

module.exports = { hasValidCsrfToken };
