const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

class EmailDeliveryError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = "EmailDeliveryError";
    this.statusCode = statusCode;
  }
}

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

const createOtpEmail = ({ otp, purpose }) => {
  const isPasswordReset = purpose === "password_reset";
  const heading = isPasswordReset ? "Reset your password" : "Welcome to LetsRento";
  const message = isPasswordReset
    ? "Use this code to continue resetting your LetsRento password."
    : "Thanks for creating a LetsRento account. Verify your email address to get started.";
  const subject = isPasswordReset
    ? "Password reset verification | LetsRento"
    : "Verify your email address | LetsRento";
  const safeOtp = escapeHtml(otp);
  const htmlContent = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;background:#f4f9f9;font-family:Arial,Helvetica,sans-serif;color:#102941">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f9f9;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:18px;overflow:hidden">
          <tr><td style="background:#ffffff;padding:24px 32px;border-bottom:1px solid #d8e6e8;color:#102941;font-size:23px;font-weight:700">
            <img src="https://letsrento.vercel.app/LetsRento.png" alt="LetsRento" width="184" height="45" style="display:block;border:0;max-width:100%;height:auto">
          </td></tr>
          <tr><td style="padding:34px 32px 22px">
            <p style="margin:0 0 10px;color:#006f65;font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase">Account security</p>
            <h1 style="margin:0 0 14px;font-size:25px;line-height:1.3">${heading}</h1>
            <p style="margin:0 0 26px;color:#344f60;font-size:15px;line-height:1.6">${message}</p>
            <div style="background:#def6f1;border:1px solid #9ddbd0;border-radius:12px;padding:20px;text-align:center">
              <span style="display:block;color:#344f60;font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase">Your verification code</span>
              <strong style="display:block;margin-top:8px;color:#00544d;font-size:36px;letter-spacing:10px">${safeOtp}</strong>
            </div>
            <p style="margin:22px 0 8px;color:#344f60;font-size:14px;line-height:1.6">This code expires in <strong>5 minutes</strong>. For your security, do not share it with anyone.</p>
            <p style="margin:0;color:#526b78;font-size:13px;line-height:1.6">If you did not request this code, you can safely ignore this email. Your account will not be changed.</p>
          </td></tr>
          <tr><td style="border-top:1px solid #d8e6e8;padding:20px 32px;color:#526b78;font-size:12px;line-height:1.6">LetsRento · Find a place to call home.<br>This is an automated security email; please do not reply.</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  const textContent = `${heading}\n\n${message}\n\nYour verification code is ${otp}. It expires in 5 minutes. Do not share it with anyone.\n\nIf you did not request this code, ignore this email.\n\nLetsRento`;
  return { subject, htmlContent, textContent };
};

const sendOtpEmail = async ({ email, otp, purpose }) => {
  const apiKey = String(process.env.BREVO_API_KEY || "").trim();
  const senderEmail = String(process.env.BREVO_SENDER_EMAIL || "").trim();
  const senderName = String(process.env.BREVO_SENDER_NAME || "").trim();
  if (!apiKey || !senderEmail || !senderName) {
    throw new EmailDeliveryError("Email delivery is not configured.", 503);
  }

  const template = createOtpEmail({ otp, purpose });
  let response;
  try {
    response = await fetch(BREVO_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: senderName },
        to: [{ email }],
        subject: template.subject,
        htmlContent: template.htmlContent,
        textContent: template.textContent,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new EmailDeliveryError("Email delivery is temporarily unavailable.", 502);
  }

  let providerError = "";
  if (!response.ok) {
    try {
      const body = await response.json();
      providerError = `${body?.code || ""} ${body?.message || ""}`;
    } catch {
      providerError = "";
    }
  }
  if (response.status === 429 || /quota|rate.?limit|daily limit|too many requests/i.test(providerError)) {
    throw new EmailDeliveryError("Email delivery quota or rate limit has been reached. Try again later.", 429);
  }
  if (!response.ok) {
    throw new EmailDeliveryError(
      response.status === 401 || response.status === 403
        ? "Email delivery credentials or sender configuration were rejected."
        : "Email delivery provider rejected the request.",
      response.status >= 500 ? 502 : 503
    );
  }
};

module.exports = { EmailDeliveryError, sendOtpEmail };
