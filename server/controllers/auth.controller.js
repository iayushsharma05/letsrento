const User = require("../models/User");
const AuthChallenge = require("../models/AuthChallenge");
const bcrypt = require("bcryptjs");
const validator = require("validator");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const authenticate = require("../middleware/auth.middleware");
const { OAuth2Client } = require("google-auth-library");

/**
 * @desc Register a new user
 * @route POST /api/auth/signup
 * @access Public
 */
const signup = async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      username,
      email,
      phone,
      password,
      confirmPassword,
    } = req.body;

    // ==========================
    // Validation
    // ==========================

    if (
      !firstName ||
      !lastName ||
      !username ||
      !email ||
      !phone ||
      !password ||
      !confirmPassword
    ) {
      return res.status(400).json({
        success: false,
        message: "All fields are required.",
      });
    }

    if (!validator.isEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Invalid email address.",
      });
    }

    const normalizedPhone = normalizeIndianMobile(phone);
    if (!normalizedPhone) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid Indian mobile number with a +91 country code.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters.",
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Passwords do not match.",
      });
    }

    // ==========================
    // Duplicate Check
    // ==========================

    const emailExists = await User.findOne({ email });

    if (emailExists) {
      return res.status(409).json({
        success: false,
        message: "Email already registered.",
      });
    }

    const usernameExists = await User.findOne({ username });

    if (usernameExists) {
      return res.status(409).json({
        success: false,
        message: "Username already taken.",
      });
    }

    const phoneExists = await User.findOne({ $or: [{ phone: normalizedPhone }, { mobile: normalizedPhone }] });

    if (phoneExists) {
      return res.status(409).json({
        success: false,
        message: "Phone number already exists.",
      });
    }

    // ==========================
    // Password Hashing
    // ==========================

    const hashedPassword = await bcrypt.hash(password, 12);

    // ==========================
    // Create User
    // ==========================

    const user = await User.create({
      firstName,
      lastName,
      username: username.toLowerCase(),
      email: email.toLowerCase(),
      phone: normalizedPhone,
      password: hashedPassword,
      role: null,
      isVerified: false,
    });

    return res.status(201).json({
      success: true,
      message: "Account created successfully.",
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("Signup Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error.",
    });
  }
};

const publicUser = (user) => ({
  id: user._id,
  firstName: user.firstName,
  lastName: user.lastName,
  username: user.username,
  email: user.email,
  phone: user.phone,
  mobile: user.mobile,
  mobileVerified: user.mobileVerified,
  profilePicture: user.profilePicture || "",
  createdAt: user.createdAt,
  gender: user.gender || "",
  city: user.city || "",
  profileComplete: Boolean(user.profileComplete),
  role: user.activeRole || (user.role === "seller" ? "tenant" : user.role === "buyer" ? "tenant" : user.role),
  activeRole: user.activeRole || (user.role === "seller" ? "owner" : user.role === "buyer" ? "tenant" : user.role),
  roles: user.roles && user.roles.length ? user.roles : (user.role === "seller" || user.role === "owner" ? ["owner"] : user.role === "buyer" || user.role === "tenant" ? ["tenant"] : []),
});

const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 30 * 24 * 60 * 60 * 1000,
};

const login = async (req, res) => {
  try {
    const identifier = (req.body.identifier || req.body.email || req.body.username || "").trim().toLowerCase();
    const { password } = req.body;
    if (!identifier || !password) return res.status(400).json({ success: false, message: "Email/username and password are required." });
    const user = await User.findOne({ $or: [{ email: identifier }, { username: identifier }] });
    if (!user?.password || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ success: false, message: "Invalid email/username or password." });
    if (!user.mobileVerified) {
      if (!user.phone) return res.status(403).json({ success: false, message: "Add a mobile number to your account before verification." });
      const challenge = await createAuthChallenge({ provider: "password", user, mobile: user.phone });
      return res.json({
        success: true,
        message: "Verify your mobile number to finish signing in.",
        requiresOtp: true,
        verificationToken: challenge.token,
        mobile: maskMobile(user.phone),
      });
    }
    // Existing accounts created before role selection default to renter mode.
    if (!user.role) { user.role = "buyer"; await user.save(); }
    const tokens = await issueSession(user, res);
    const publicAccount = publicUser(user);
    const needsProfile = !user.firstName || !user.lastName || !user.city;
    return res.json({
      success: true,
      message: "Welcome back!",
      token: tokens.accessToken,
      user: publicAccount,
      needsProfile,
      redirectTo: needsProfile ? "/complete-profile" : user.activeRole === "owner" ? "/seller" : "/buyer",
    });
  } catch (error) {
    console.error("Login Error:", error);
    return res.status(500).json({ success: false, message: "Internal Server Error." });
  }
};

const logout = (_req, res) => {
  res.clearCookie("letsrento_session", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  res.clearCookie("letsrento_refresh", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  return res.json({ success: true, message: "Logged out successfully." });
};

const getCurrentUser = async (req, res) => {
  const user = await User.findById(req.auth.userId);
  if (!user) return res.status(404).json({ success: false, message: "User not found." });
  return res.json({ success: true, user: publicUser(user), redirectTo: user.role === "seller" ? "/seller" : "/buyer" });
};

const selectRole = async (req, res) => {
  try {
    const { role } = req.body;
    if (!["tenant", "owner", "buyer", "seller"].includes(role)) return res.status(400).json({ success: false, message: "Choose a valid account type." });
    const normalizedRole = role === "buyer" ? "tenant" : role === "seller" ? "owner" : role;
    if (normalizedRole === "admin") return res.status(403).json({ success: false, message: "Admin accounts cannot be selected through account settings." });
    const token = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : req.cookies?.letsrento_session;
    if (!token) return res.status(401).json({ success: false, message: "Authentication is required." });
    if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, message: "Server authentication is not configured." });
    const { userId } = require("jsonwebtoken").verify(token, process.env.JWT_SECRET);
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (normalizedRole === "admin" || user.role === "admin") return res.status(403).json({ success: false, message: "Admin accounts cannot be selected through account settings." });
    user.role = normalizedRole;
    user.activeRole = normalizedRole;
    user.roles = [...new Set([...(user.roles || []), normalizedRole])];
    await user.save();
    return res.json({ success: true, message: "Your account is ready.", user: publicUser(user) });
  } catch (error) {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }
};

const sendResetOtp = async (req, res) => {
  try {
    const user = await User.findOne({ email: req.body.email?.toLowerCase() });
    if (!user) return res.status(404).json({ success: false, message: "No account was found with that email." });
    const otp = crypto.randomInt(100000, 1000000).toString();
    user.resetOtp = await bcrypt.hash(otp, 10);
    user.resetOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
      return res.status(500).json({ success: false, message: "Email delivery is not configured. Add SMTP settings to the server environment." });
    }
    const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === "true", auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
    await transporter.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: user.email, subject: "Your LetsRento password reset code", text: `Your LetsRento password reset code is ${otp}. It expires in 10 minutes.` });
    return res.json({ success: true, message: "A verification code has been sent to your email." });
  } catch (error) {
    console.error("Password reset email error:", error);
    return res.status(500).json({ success: false, message: "We could not send the verification code." });
  }
};

const resetPassword = async (req, res) => {
  try {
    const { email, otp, password } = req.body;
    const user = await User.findOne({ email: email?.toLowerCase() });
    const validOtp = user && user.resetOtp && user.resetOtpExpires > Date.now() && await bcrypt.compare(otp || "", user.resetOtp);
    if (!validOtp) return res.status(400).json({ success: false, message: "That verification code is invalid or has expired." });
    if (!password || password.length < 8) return res.status(400).json({ success: false, message: "Password must be at least 8 characters." });
    user.password = await bcrypt.hash(password, 12);
    user.resetOtp = undefined;
    user.resetOtpExpires = undefined;
    await user.save();
    return res.json({ success: true, message: "Password updated. You can now log in." });
  } catch (error) {
    return res.status(500).json({ success: false, message: "We could not reset your password." });
  }
};

const otpAttemptsByKey = new Map();
const otpSendCooldownByKey = new Map();
const otpRateWindows = new Map();

const isOtpRequestAllowed = (ip) => {
  const now = Date.now();
  const current = otpRateWindows.get(ip);
  const window = !current || current.resetAt <= now
    ? { count: 0, resetAt: now + 60 * 60 * 1000 }
    : current;
  if (window.count >= 10) return false;
  window.count += 1;
  otpRateWindows.set(ip, window);
  return true;
};

const sendWhatsAppOtp = async (mobile, otp) => {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  if (!accountSid || !authToken || !from) {
    throw new Error("Twilio WhatsApp credentials are not configured.");
  }
  const normalizedFrom = from.startsWith("whatsapp:") ? from : `whatsapp:${from}`;
  const body = new URLSearchParams({
    From: normalizedFrom,
    To: `whatsapp:${mobile}`,
    Body: `Your LetsRento verification code is ${otp}. It expires in 5 minutes.`,
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    }
  );
  if (!response.ok) throw new Error("WhatsApp OTP provider rejected the request.");
};

const normalizeIndianMobile = (value) => {
  const raw = String(value || "").trim();
  const digits = String(value || "").replace(/\D/g, "");
  if (raw.startsWith("+") && !digits.startsWith("91")) return null;
  const local = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 10
      ? digits
      : null;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
};

const maskMobile = (value) => {
  const normalized = normalizeIndianMobile(value);
  return normalized ? `${normalized.slice(0, 3)}******${normalized.slice(-3)}` : "";
};

const createAuthChallenge = async ({ provider, user, googleId, email, firstName, lastName, mobile }) => {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is not configured.");
  const challenge = await AuthChallenge.create({
    provider,
    user: user?._id,
    googleId,
    email,
    firstName,
    lastName,
    mobile: normalizeIndianMobile(mobile) || undefined,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });
  const token = require("jsonwebtoken").sign(
    { challengeId: challenge._id.toString(), purpose: "account_verification" },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  return { challenge, token };
};

const getAuthChallenge = async (token) => {
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const payload = require("jsonwebtoken").verify(token, process.env.JWT_SECRET);
    if (payload.purpose !== "account_verification" || !payload.challengeId) return null;
    return AuthChallenge.findOne({ _id: payload.challengeId, expiresAt: { $gt: new Date() } });
  } catch {
    return null;
  }
};

const issueSession = async (user, res) => {
  const jwt = require("jsonwebtoken");
  if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET) throw new Error("Token secrets are not configured.");
  const accessToken = jwt.sign({ userId: user._id.toString(), role: user.activeRole || user.role }, process.env.JWT_SECRET, { expiresIn: "15m" });
  const refreshToken = jwt.sign({ userId: user._id.toString(), type: "refresh" }, process.env.JWT_REFRESH_SECRET, { expiresIn: "90d" });
  user.refreshTokenHash = await bcrypt.hash(refreshToken, 12);
  await user.save();
  res.cookie("letsrento_session", accessToken, { ...sessionCookieOptions, maxAge: 15 * 60 * 1000 });
  res.cookie("letsrento_refresh", refreshToken, { ...sessionCookieOptions, maxAge: 90 * 24 * 60 * 60 * 1000 });
  return { accessToken, refreshToken };
};

const sendMobileOtp = async (req, res) => {
  try {
    const mobile = normalizeIndianMobile(req.body.mobile);
    if (!mobile) return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });
    const now = Date.now();
    const ipKey = req.ip || "unknown";
    const mobileKey = `mobile:${mobile}`;
    const ipMobileKey = `ip:${ipKey}:${mobile}`;
    if (otpSendCooldownByKey.get(mobileKey) > now || otpSendCooldownByKey.get(ipMobileKey) > now) {
      return res.status(429).json({ success: false, message: "Please wait 30 seconds before requesting another OTP." });
    }
    if ((otpAttemptsByKey.get(ipKey) || 0) >= 10) {
      return res.status(429).json({ success: false, message: "Too many OTP requests. Try again later." });
    }
    otpSendCooldownByKey.set(mobileKey, now + 30000);
    otpSendCooldownByKey.set(ipMobileKey, now + 30000);
    otpAttemptsByKey.set(ipKey, (otpAttemptsByKey.get(ipKey) || 0) + 1);

    let user = await User.findOne({ $or: [{ mobile }, { phone: mobile }] });
    if (!user) user = await User.create({ mobile, phone: mobile, mobileVerified: false });
    if (user.otpBlockedUntil && user.otpBlockedUntil > new Date(now)) {
      return res.status(423).json({ success: false, message: "This number is temporarily blocked. Try again later." });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    user.otpHash = await bcrypt.hash(otp, 10);
    user.otpExpiresAt = new Date(now + 5 * 60 * 1000);
    user.otpAttempts = 0;
    user.otpResendAt = new Date(now + 30000);
    await user.save();

    let mockOtp = false;
    const provider = process.env.SMS_PROVIDER || (process.env.TWILIO_ACCOUNT_SID ? "twilio-whatsapp" : "");
    if (process.env.NODE_ENV !== "production" && process.env.MOCK_OTP === "true") {
      mockOtp = true;
    } else if (provider === "twilio-whatsapp") {
      if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM) {
        await sendWhatsAppOtp(mobile, otp);
      } else {
        return res.status(503).json({ success: false, message: "WhatsApp OTP delivery is not configured." });
      }
    } else if (process.env.SMS_WEBHOOK_URL) {
      await fetch(process.env.SMS_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mobile, otp, expiresInMinutes: 5 }),
      });
    } else if (process.env.NODE_ENV !== "production" && process.env.MOCK_OTP === "true") {
      mockOtp = true;
    } else {
      return res.status(503).json({ success: false, message: "OTP delivery is not configured." });
    }

    return res.json({
      success: true,
      message: "OTP sent successfully.",
      ...(mockOtp ? { developmentOtp: otp } : {}),
    });
  } catch (error) {
    console.error("OTP send error:", error.message);
    return res.status(500).json({ success: false, message: "Could not send OTP." });
  }
};

const verifyMobileOtp = async (req, res) => {
  try {
    const mobile = normalizeIndianMobile(req.body.mobile);
    const otp = String(req.body.otp || "").trim();
    if (!mobile || !/^\d{6}$/.test(otp)) return res.status(400).json({ success: false, message: "Enter a valid mobile number and 6-digit OTP." });
    const user = await User.findOne({ $or: [{ mobile }, { phone: mobile }] });
    if (!user || !user.otpHash || !user.otpExpiresAt) return res.status(400).json({ success: false, message: "Request a new OTP before verifying." });
    if (user.otpBlockedUntil && user.otpBlockedUntil > new Date()) return res.status(423).json({ success: false, message: "This number is temporarily blocked. Try again later." });
    if (user.otpExpiresAt < new Date()) return res.status(400).json({ success: false, message: "This OTP has expired. Request a new one." });
    const valid = await bcrypt.compare(otp, user.otpHash);
    if (!valid) {
      user.otpAttempts = (user.otpAttempts || 0) + 1;
      if (user.otpAttempts >= 5) user.otpBlockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      await user.save();
      return res.status(400).json({ success: false, message: "Invalid OTP.", attemptsRemaining: Math.max(0, 5 - user.otpAttempts) });
    }
    user.mobile = mobile;
    user.phone = mobile;
    user.mobileVerified = true;
    user.otpHash = undefined;
    user.otpExpiresAt = undefined;
    user.otpAttempts = 0;
    user.otpBlockedUntil = undefined;
    const needsProfile = !user.firstName || !user.lastName;
    await user.save();
    const tokens = await issueSession(user, res);
    return res.json({
      success: true,
      message: "Mobile number verified.",
      token: tokens.accessToken,
      user: publicUser(user),
      needsProfile,
      redirectTo: needsProfile ? "/complete-profile" : user.activeRole === "owner" ? "/seller" : "/buyer",
    });
  } catch (error) {
    console.error("OTP verify error:", error.message);
    return res.status(500).json({ success: false, message: "Could not verify OTP." });
  }
};

const googleSignIn = async (req, res) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return res.status(503).json({ success: false, message: "Google sign-in is not configured on the server." });
    const credential = String(req.body.credential || "");
    if (!credential) return res.status(400).json({ success: false, message: "Google credential is required." });

    const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: credential, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({ success: false, message: "Google could not verify this account." });
    }

    const email = payload.email.toLowerCase();
    let user = await User.findOne({ $or: [{ googleId: payload.sub }, { email }] });
    if (user && user.googleId && user.googleId !== payload.sub) {
      return res.status(409).json({ success: false, message: "This email is connected to another Google account." });
    }
    if (user && user.googleId !== payload.sub) {
      user.googleId = payload.sub;
      await user.save();
    }

    if (user?.mobileVerified) {
      const tokens = await issueSession(user, res);
      const needsProfile = !user.firstName || !user.lastName || !user.city;
      return res.json({
        success: true,
        message: "Signed in with Google.",
        token: tokens.accessToken,
        user: publicUser(user),
        needsProfile,
        redirectTo: needsProfile ? "/complete-profile" : user.activeRole === "owner" ? "/seller" : user.activeRole === "tenant" ? "/buyer" : "/choose-role",
      });
    }

    const names = String(payload.name || "").trim().split(/\s+/);
    const firstName = String(payload.given_name || names[0] || "").trim();
    const lastName = String(payload.family_name || names.slice(1).join(" ") || "").trim();
    const { challenge, token } = await createAuthChallenge({
      provider: "google",
      user,
      googleId: payload.sub,
      email,
      firstName,
      lastName,
      mobile: user?.mobile || user?.phone,
    });
    return res.json({
      success: true,
      message: "Verify your mobile number to finish signing in.",
      requiresOtp: true,
      verificationToken: token,
      mobile: maskMobile(challenge.mobile),
    });
  } catch (error) {
    console.error("Google sign-in error:", error.message);
    return res.status(401).json({ success: false, message: "Google sign-in failed. Please try again." });
  }
};

const sendVerificationOtp = async (req, res) => {
  try {
    const challenge = await getAuthChallenge(req.body.verificationToken);
    if (!challenge) return res.status(401).json({ success: false, message: "This verification session has expired. Sign in again." });
    const now = Date.now();
    if (challenge.otpRequestedAt && now - challenge.otpRequestedAt.getTime() < 30000) {
      return res.status(429).json({ success: false, message: "Please wait 30 seconds before requesting another OTP." });
    }
    const ipKey = req.ip || "unknown";
    if (!isOtpRequestAllowed(ipKey)) return res.status(429).json({ success: false, message: "Too many OTP requests. Try again later." });
    const mobile = normalizeIndianMobile(req.body.mobile || challenge.mobile);
    if (!mobile) return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });
    if (challenge.user) {
      const user = await User.findById(challenge.user);
      if (!user) return res.status(404).json({ success: false, message: "Account not found. Sign in again." });
      const existingMobile = normalizeIndianMobile(user.mobile || user.phone);
      if (existingMobile && existingMobile !== mobile) {
        return res.status(400).json({ success: false, message: "Verify using the mobile number already on this account." });
      }
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    challenge.mobile = mobile;
    challenge.otpHash = await bcrypt.hash(otp, 10);
    challenge.otpExpiresAt = new Date(now + 5 * 60 * 1000);
    challenge.otpAttempts = 0;
    challenge.otpRequestedAt = new Date(now);
    await challenge.save();

    const provider = process.env.SMS_PROVIDER || (process.env.TWILIO_ACCOUNT_SID ? "twilio-whatsapp" : "");
    const mockOtp = process.env.NODE_ENV !== "production" && process.env.MOCK_OTP === "true";
    if (mockOtp) {
      return res.json({ success: true, message: "Development OTP is ready.", developmentOtp: otp });
    }
    if (provider === "twilio-whatsapp" && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM) {
      await sendWhatsAppOtp(mobile, otp);
      return res.json({ success: true, message: "OTP sent to your WhatsApp.", mobile: maskMobile(mobile) });
    }
    return res.status(503).json({ success: false, message: "WhatsApp OTP delivery is not configured." });
  } catch (error) {
    console.error("Account verification OTP error:", error.message);
    return res.status(500).json({ success: false, message: "Could not send verification OTP." });
  }
};

const verifyAuthOtp = async (req, res) => {
  try {
    const challenge = await getAuthChallenge(req.body.verificationToken);
    const otp = String(req.body.otp || "").trim();
    if (!challenge) return res.status(401).json({ success: false, message: "This verification session has expired. Sign in again." });
    if (!challenge.otpHash || !challenge.otpExpiresAt) return res.status(400).json({ success: false, message: "Request an OTP before verifying." });
    if (challenge.otpExpiresAt < new Date()) return res.status(400).json({ success: false, message: "This OTP has expired. Request a new one." });
    if (challenge.otpAttempts >= 5) return res.status(423).json({ success: false, message: "Too many attempts. Sign in again to restart verification." });
    if (!/^\d{6}$/.test(otp) || !(await bcrypt.compare(otp, challenge.otpHash))) {
      challenge.otpAttempts += 1;
      await challenge.save();
      return res.status(400).json({ success: false, message: "Invalid OTP.", attemptsRemaining: Math.max(0, 5 - challenge.otpAttempts) });
    }

    const mobile = normalizeIndianMobile(challenge.mobile);
    if (!mobile) return res.status(400).json({ success: false, message: "Mobile number is invalid. Request a new OTP." });
    let user = challenge.user ? await User.findById(challenge.user) : await User.findOne({ $or: [{ googleId: challenge.googleId }, { email: challenge.email }] });
    const existingPhoneUser = await User.findOne({ $or: [{ phone: mobile }, { mobile }] });
    if (existingPhoneUser && (!user || String(existingPhoneUser._id) !== String(user._id))) {
      return res.status(409).json({ success: false, message: "This mobile number is already connected to another account." });
    }
    if (!user) {
      user = new User({
        firstName: challenge.firstName,
        lastName: challenge.lastName || "",
        email: challenge.email,
        googleId: challenge.googleId,
        phone: mobile,
      });
    } else if (user.phone && normalizeIndianMobile(user.phone) !== mobile) {
      return res.status(400).json({ success: false, message: "Verify using the mobile number already on this account." });
    }
    if (challenge.provider === "google" && !user.googleId) user.googleId = challenge.googleId;
    user.mobile = mobile;
    user.phone = mobile;
    user.mobileVerified = true;
    user.isVerified = true;
    user.otpHash = undefined;
    user.otpExpiresAt = undefined;
    user.otpAttempts = 0;
    await user.save();
    await AuthChallenge.deleteOne({ _id: challenge._id });

    const tokens = await issueSession(user, res);
    const needsProfile = !user.firstName || !user.lastName || !user.city;
    return res.json({
      success: true,
      message: "Account verified.",
      token: tokens.accessToken,
      user: publicUser(user),
      needsProfile,
      redirectTo: needsProfile ? "/complete-profile" : user.activeRole === "owner" ? "/seller" : user.activeRole === "tenant" ? "/buyer" : "/choose-role",
    });
  } catch (error) {
    console.error("Account verification error:", error.message);
    return res.status(500).json({ success: false, message: "Could not verify this account." });
  }
};

const switchAccount = async (req, res) => {
  try {
    const requestedRole = req.body.role;
    if (!["tenant", "owner"].includes(requestedRole)) return res.status(400).json({ success: false, message: "Choose Tenant or Owner." });
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (user.role === "admin") return res.status(403).json({ success: false, message: "Admin accounts cannot switch roles." });
    user.activeRole = requestedRole;
    user.role = requestedRole;
    user.roles = [...new Set([...(user.roles || []), requestedRole])];
    await user.save();
    return res.json({ success: true, user: publicUser(user), redirectTo: requestedRole === "owner" ? "/seller" : "/buyer" });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not switch account." });
  }
};

const refreshSession = async (req, res) => {
  try {
    const refreshToken = req.cookies?.letsrento_refresh;
    if (!refreshToken) return res.status(401).json({ success: false, message: "Refresh session is missing." });
    const jwt = require("jsonwebtoken");
    const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    if (payload.type !== "refresh") return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    const user = await User.findById(payload.userId);
    if (user && !user.mobileVerified) return res.status(403).json({ success: false, verificationRequired: true, message: "Verify your mobile number before continuing." });
    if (!user?.refreshTokenHash || !(await bcrypt.compare(refreshToken, user.refreshTokenHash))) return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    const tokens = await issueSession(user, res);
    return res.json({ success: true, token: tokens.accessToken, user: publicUser(user) });
  } catch (error) {
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) {
      return res.status(401).json({ success: false, message: "Refresh session is invalid or expired." });
    }
    console.error("Session refresh failed:", error);
    return res.status(500).json({ success: false, message: "Could not refresh the session." });
  }
};

const updateProfile = async (req, res) => {
  try {
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    const firstName = String(req.body.firstName || "").trim();
    const lastName = String(req.body.lastName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const gender = String(req.body.gender || "");
    const city = String(req.body.city || "").trim();
    if (!firstName || !lastName || !city) return res.status(400).json({ success: false, message: "Name and city are required." });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: "Enter a valid email address." });
    if (email) {
      const duplicate = await User.findOne({ email, _id: { $ne: user._id } });
      if (duplicate) return res.status(409).json({ success: false, message: "This email is already used by another account." });
    }
    user.firstName = firstName;
    user.lastName = lastName;
    user.email = email || undefined;
    user.gender = ["Male","Female","Non-binary","Prefer not to say"].includes(gender) ? gender : "";
    user.city = city;
    user.profileComplete = true;
    await user.save();
    return res.json({ success: true, message: "Profile created successfully.", user: publicUser(user) });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not save profile." });
  }
};

const updateProfilePicture = async (req, res) => {
  if (!req.file?.path) return res.status(400).json({ success: false, message: "Choose an image to upload." });
  try {
    const user = await User.findByIdAndUpdate(
      req.auth.userId,
      { $set: { profilePicture: req.file.path } },
      { new: true, runValidators: true }
    );
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    return res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error("Profile picture update error:", error);
    return res.status(500).json({ success: false, message: "Could not update your profile picture." });
  }
};

module.exports = {
  signup, login, logout, getCurrentUser, selectRole, sendResetOtp, resetPassword, authenticate,
  sendMobileOtp, verifyMobileOtp, googleSignIn, sendVerificationOtp, verifyAuthOtp,
  switchAccount, refreshSession, updateProfile, updateProfilePicture,
};
