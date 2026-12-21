const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const mongoose = require("mongoose");
const validator = require("validator");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const PasswordResetChallenge = require("../models/PasswordResetChallenge");
const { issueSession, publicUser, sessionCookieOptions } = require("./auth.controller");
const { EmailDeliveryError, sendOtpEmail } = require("../services/email.service");
const {
  createChallengeToken,
  createOtp,
  createOtpDigest,
  enforceSendLimits,
  enforceVerifyIpLimit,
  hashToken,
} = require("../services/emailOtp.service");

const otpLifetimeMs = 5 * 60 * 1000;
const resendCooldownMs = 60 * 1000;
const pendingLifetimeMs = 60 * 60 * 1000;
const resetTokenLifetimeMs = 10 * 60 * 1000;

class OtpConfigurationError extends Error {
  constructor() {
    super("OTP configuration is invalid.");
    this.name = "OtpConfigurationError";
  }
}

const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

const normalizeIndianPhone = (value) => {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && !digits.startsWith("91")) return null;
  const local = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 10
      ? digits
      : "";
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
};

const validateRegistration = (body) => {
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const username = String(body.username || "").trim().toLowerCase();
  const email = normalizeEmail(body.email);
  const phone = normalizeIndianPhone(body.phone);
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");

  if (body.terms !== true) return { error: "Accept the terms to create an account." };
  if (!firstName || firstName.length > 50 || !lastName || lastName.length > 50) {
    return { error: "Enter a first and last name (up to 50 characters each)." };
  }
  if (!validator.isEmail(email) || email.length > 254) return { error: "Enter a valid email address." };
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
    return { error: "Username must be 3–30 characters and use letters, numbers, dots, underscores, or hyphens." };
  }
  if (!phone) return { error: "Enter a valid Indian mobile number. It is saved as a profile field and is not verified." };
  if (password.length < 8 || password.length > 128) return { error: "Password must be between 8 and 128 characters." };
  if (password !== confirmPassword) return { error: "Passwords do not match." };
  return { firstName, lastName, username, email, phone, password };
};

const otpErrorResponse = (res, error, operation) => {
  if (error instanceof EmailDeliveryError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.statusCode === 429
        ? "Email delivery quota or rate limit has been reached. Try again later."
        : error.statusCode === 503
          ? "Email verification is not configured or was rejected by the email provider."
          : "Email delivery is temporarily unavailable. Try again later.",
    });
  }
  if (error?.name === "OtpConfigurationError") {
    return res.status(503).json({ success: false, message: "Email verification is not configured on the server." });
  }
  if (error?.code === 11000) {
    return res.status(409).json({ success: false, message: "An account with these details already exists. Please log in." });
  }
  console.error(`${operation} failed:`, error?.name || "Error");
  return res.status(500).json({ success: false, message: "Could not complete the request. Please try again." });
};

const consumeSendLimits = async (email, req, res) => {
  const allowed = await enforceSendLimits({ email, ip: req.ip });
  if (!allowed) {
    res.status(429).json({ success: false, message: "Too many verification emails. Wait before trying again." });
    return false;
  }
  return true;
};

const sendEmailOtp = async (req, res) => {
  let pending;
  try {
    const registration = validateRegistration(req.body || {});
    if (registration.error) return res.status(400).json({ success: false, message: registration.error });

    const phoneForms = [
      registration.phone,
      registration.phone.slice(3),
      registration.phone.slice(1),
    ];
    const duplicate = await User.findOne({
      $or: [
        { email: registration.email },
        { username: registration.username },
        { phone: { $in: phoneForms } },
        { mobile: { $in: phoneForms } },
      ],
    }).select("email username phone mobile");
    if (duplicate) {
      const field = duplicate.email === registration.email
        ? "email"
        : duplicate.username === registration.username
          ? "username"
          : "phone number";
      return res.status(409).json({ success: false, message: `This ${field} is already registered.` });
    }

    const now = new Date();
    const previousPending = await PendingRegistration.findOne({ email: registration.email });
    if (previousPending?.resendAfter > now) {
      const seconds = Math.ceil((previousPending.resendAfter.getTime() - now.getTime()) / 1000);
      return res.status(429).json({ success: false, message: `Wait ${seconds} seconds before requesting another code.` });
    }
    if (!await consumeSendLimits(registration.email, req, res)) return undefined;

    const challengeToken = createChallengeToken();
    const otp = createOtp();
    const passwordHash = await bcrypt.hash(registration.password, 12);
    const challengeTokenHash = hashToken(challengeToken);
    const challengeData = {
      ...registration,
      password: undefined,
      confirmPassword: undefined,
      passwordHash,
      challengeTokenHash,
      otpDigest: createOtpDigest({
        purpose: "registration",
        email: registration.email,
        challengeToken,
        otp,
      }),
      otpExpiresAt: new Date(now.getTime() + otpLifetimeMs),
      attempts: 0,
      resendAfter: new Date(now.getTime() + resendCooldownMs),
      expiresAt: new Date(now.getTime() + pendingLifetimeMs),
    };
    delete challengeData.password;
    delete challengeData.confirmPassword;
    pending = await PendingRegistration.findOneAndUpdate(
      { email: registration.email },
      { $set: challengeData },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    try {
      await sendOtpEmail({ email: registration.email, otp, purpose: "registration" });
    } catch (error) {
      await PendingRegistration.deleteOne({ _id: pending._id, challengeTokenHash });
      throw error;
    }

    return res.status(202).json({
      success: true,
      message: "A verification code has been sent to your email.",
      challengeToken,
      email: registration.email,
      resendAfterSeconds: 60,
    });
  } catch (error) {
    return otpErrorResponse(res, error, "Registration email OTP request");
  }
};

const sendRegistrationOtpAgain = async ({ challengeToken, req, res }) => {
  const tokenHash = hashToken(challengeToken);
  const now = new Date();
  const pending = await PendingRegistration.findOne({
    challengeTokenHash: tokenHash,
    expiresAt: { $gt: now },
  });
  if (!pending) return res.status(400).json({ success: false, message: "This registration verification has expired. Start again." });
  if (pending.resendAfter > now) {
    const seconds = Math.ceil((pending.resendAfter.getTime() - now.getTime()) / 1000);
    return res.status(429).json({ success: false, message: `Wait ${seconds} seconds before requesting another code.` });
  }
  if (!await consumeSendLimits(pending.email, req, res)) return undefined;

  const otp = createOtp();
  const nextResendAfter = new Date(now.getTime() + resendCooldownMs);
  const updated = await PendingRegistration.findOneAndUpdate(
    {
      _id: pending._id,
      challengeTokenHash: tokenHash,
      resendAfter: pending.resendAfter,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        otpDigest: createOtpDigest({ purpose: "registration", email: pending.email, challengeToken, otp }),
        otpExpiresAt: new Date(now.getTime() + otpLifetimeMs),
        attempts: 0,
        resendAfter: nextResendAfter,
        expiresAt: new Date(now.getTime() + pendingLifetimeMs),
      },
    },
    { new: true }
  );
  if (!updated) return res.status(409).json({ success: false, message: "The verification request changed. Try again." });
  try {
    await sendOtpEmail({ email: pending.email, otp, purpose: "registration" });
  } catch (error) {
    await PendingRegistration.deleteOne({ _id: pending._id, challengeTokenHash: tokenHash });
    throw error;
  }
  return res.json({ success: true, message: "A new verification code has been sent.", resendAfterSeconds: 60 });
};

const resendPasswordResetOtp = async ({ challengeToken, req, res }) => {
  const tokenHash = hashToken(challengeToken);
  const now = new Date();
  const challenge = await PasswordResetChallenge.findOne({
    challengeTokenHash: tokenHash,
    expiresAt: { $gt: now },
  });
  if (!challenge) return res.status(400).json({ success: false, message: "This reset verification has expired. Start again." });
  if (challenge.verifiedAt) {
    return res.status(409).json({ success: false, message: "Your email is verified. Continue to set your new password." });
  }
  if (challenge.resendAfter > now) {
    const seconds = Math.ceil((challenge.resendAfter.getTime() - now.getTime()) / 1000);
    return res.status(429).json({ success: false, message: `Wait ${seconds} seconds before requesting another code.` });
  }
  if (!await consumeSendLimits(challenge.email, req, res)) return undefined;

  const otp = createOtp();
  const nextResendAfter = new Date(now.getTime() + resendCooldownMs);
  const updated = await PasswordResetChallenge.findOneAndUpdate(
    {
      _id: challenge._id,
      challengeTokenHash: tokenHash,
      resendAfter: challenge.resendAfter,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        otpDigest: createOtpDigest({ purpose: "password_reset", email: challenge.email, challengeToken, otp }),
        otpExpiresAt: new Date(now.getTime() + otpLifetimeMs),
        attempts: 0,
        resendAfter: nextResendAfter,
        expiresAt: new Date(now.getTime() + pendingLifetimeMs),
      },
      $unset: { resetTokenDigest: "", resetTokenExpiresAt: "", verifiedAt: "" },
    },
    { new: true }
  );
  if (!updated) return res.status(409).json({ success: false, message: "The verification request changed. Try again." });
  try {
    await sendOtpEmail({ email: challenge.email, otp, purpose: "password_reset" });
  } catch (error) {
    await PasswordResetChallenge.deleteOne({ _id: challenge._id, challengeTokenHash: tokenHash });
    throw error;
  }
  return res.json({ success: true, message: "If an account exists for this email, a new code has been sent.", resendAfterSeconds: 60 });
};

const resendEmailOtp = async (req, res) => {
  const body = req.body || {};
  const challengeToken = String(body.challengeToken || "");
  if (challengeToken.length < 30 || challengeToken.length > 200) {
    return res.status(400).json({ success: false, message: "The verification session is invalid. Start again." });
  }
  try {
    if (body.purpose === "password_reset") {
      return await resendPasswordResetOtp({ challengeToken, req, res });
    }
    return await sendRegistrationOtpAgain({ challengeToken, req, res });
  } catch (error) {
    return otpErrorResponse(res, error, "Email OTP resend");
  }
};

const safeDigestMatch = (storedDigest, candidateDigest) => {
  if (!/^[a-f0-9]{64}$/.test(storedDigest || "") || !/^[a-f0-9]{64}$/.test(candidateDigest || "")) return false;
  return crypto.timingSafeEqual(Buffer.from(storedDigest, "hex"), Buffer.from(candidateDigest, "hex"));
};

const verifyEmailOtp = async (req, res) => {
  const body = req.body || {};
  const challengeToken = String(body.challengeToken || "");
  const otp = String(body.otp || "").trim();
  if (challengeToken.length < 30 || challengeToken.length > 200 || !otp) {
    return res.status(400).json({ success: false, message: "Enter the verification code sent to your email." });
  }
  try {
    if (!await enforceVerifyIpLimit(req.ip)) {
      return res.status(429).json({ success: false, message: "Too many verification attempts. Try again later." });
    }
    const tokenHash = hashToken(challengeToken);
    const now = new Date();
    const pending = await PendingRegistration.findOne({ challengeTokenHash: tokenHash });
    if (!pending || pending.expiresAt <= now) {
      return res.status(400).json({ success: false, message: "This registration verification has expired. Start again." });
    }
    if (pending.otpExpiresAt <= now) {
      return res.status(400).json({ success: false, message: "This code has expired. Request a new one." });
    }
    if (pending.attempts >= 5) {
      return res.status(423).json({ success: false, message: "Too many incorrect codes. Request a new verification email." });
    }

    const candidateDigest = createOtpDigest({
      purpose: "registration",
      email: pending.email,
      challengeToken,
      otp,
    });
    if (!/^\d{6}$/.test(otp) || !safeDigestMatch(pending.otpDigest, candidateDigest)) {
      const updated = await PendingRegistration.findOneAndUpdate(
        {
          _id: pending._id,
          challengeTokenHash: tokenHash,
          expiresAt: { $gt: now },
          otpExpiresAt: { $gt: now },
          attempts: { $lt: 5 },
        },
        { $inc: { attempts: 1 } },
        { new: true }
      );
      if (!updated) return res.status(423).json({ success: false, message: "This code is expired or has already been used." });
      return res.status(400).json({
        success: false,
        message: "That code is incorrect.",
        attemptsRemaining: Math.max(0, 5 - updated.attempts),
      });
    }

    const session = await mongoose.startSession();
    let user;
    try {
      await session.withTransaction(async () => {
        const consumed = await PendingRegistration.findOneAndUpdate(
          {
            _id: pending._id,
            challengeTokenHash: tokenHash,
            otpDigest: candidateDigest,
            expiresAt: { $gt: now },
            otpExpiresAt: { $gt: now },
            attempts: { $lt: 5 },
          },
          { $unset: { otpDigest: "" } },
          { new: true, session }
        );
        if (!consumed) {
          const error = new Error("Verification challenge is no longer available.");
          error.name = "OtpChallengeUnavailable";
          throw error;
        }

        user = new User({
          firstName: consumed.firstName,
          lastName: consumed.lastName,
          username: consumed.username,
          email: consumed.email,
          phone: consumed.phone,
          mobile: consumed.phone,
          password: consumed.passwordHash,
          authenticationProviders: ["password"],
          isVerified: true,
          role: null,
        });
        await user.save({ session });
        await PendingRegistration.deleteOne({ _id: consumed._id }, { session });
      });
    } finally {
      await session.endSession();
    }

    const tokens = await issueSession(user, res);
    const needsProfile = !user.firstName || !user.lastName || !user.city;
    return res.json({
      success: true,
      message: "Email verified. Your account is ready.",
      token: tokens.accessToken,
      user: publicUser(user),
      needsProfile,
      redirectTo: needsProfile ? "/complete-profile" : "/choose-role",
    });
  } catch (error) {
    if (error?.name === "OtpChallengeUnavailable") {
      return res.status(400).json({ success: false, message: "This code is expired or has already been used." });
    }
    return otpErrorResponse(res, error, "Registration email OTP verification");
  }
};

const forgotPassword = async (req, res) => {
  const email = normalizeEmail((req.body || {}).email);
  if (!validator.isEmail(email) || email.length > 254) {
    return res.status(400).json({ success: false, message: "Enter a valid email address." });
  }
  try {
    const user = await User.findOne({ email }).select("_id email");
    const now = new Date();
    const existing = await PasswordResetChallenge.findOne({ email });
    if (existing?.resendAfter > now) {
      return res.status(429).json({ success: false, message: "Wait before requesting another password reset email." });
    }
    if (!await consumeSendLimits(email, req, res)) return undefined;

    const challengeToken = createChallengeToken();
    const otp = createOtp();
    const challengeTokenHash = hashToken(challengeToken);
    const challengeSet = {
      challengeTokenHash,
      otpDigest: createOtpDigest({ purpose: "password_reset", email, challengeToken, otp }),
      otpExpiresAt: new Date(now.getTime() + otpLifetimeMs),
      attempts: 0,
      resendAfter: new Date(now.getTime() + resendCooldownMs),
      expiresAt: new Date(now.getTime() + pendingLifetimeMs),
    };
    const challengeUnset = {
      resetTokenDigest: "",
      resetTokenExpiresAt: "",
      verifiedAt: "",
      consumedAt: "",
    };
    if (user) challengeSet.user = user._id;
    else challengeUnset.user = "";
    const challenge = await PasswordResetChallenge.findOneAndUpdate(
      { email },
      {
        $set: challengeSet,
        $unset: challengeUnset,
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    try {
      await sendOtpEmail({ email, otp, purpose: "password_reset" });
    } catch (error) {
      await PasswordResetChallenge.deleteOne({ _id: challenge._id, challengeTokenHash });
      throw error;
    }

    return res.status(202).json({
      success: true,
      message: "If an account exists for that email, a verification code has been sent.",
      challengeToken,
      resendAfterSeconds: 60,
    });
  } catch (error) {
    return otpErrorResponse(res, error, "Password reset email OTP request");
  }
};

const verifyResetOtp = async (req, res) => {
  const body = req.body || {};
  const challengeToken = String(body.challengeToken || "");
  const otp = String(body.otp || "").trim();
  if (challengeToken.length < 30 || challengeToken.length > 200 || !otp) {
    return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
  }
  try {
    if (!await enforceVerifyIpLimit(req.ip)) {
      return res.status(429).json({ success: false, message: "Too many verification attempts. Try again later." });
    }
    const tokenHash = hashToken(challengeToken);
    const now = new Date();
    const challenge = await PasswordResetChallenge.findOne({ challengeTokenHash: tokenHash });
    if (
      !challenge
      || challenge.expiresAt <= now
      || challenge.otpExpiresAt <= now
      || challenge.attempts >= 5
    ) {
      return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    }
    const candidateDigest = createOtpDigest({ purpose: "password_reset", email: challenge.email, challengeToken, otp });
    if (
      !/^\d{6}$/.test(otp)
      || !challenge.user
      || !safeDigestMatch(challenge.otpDigest, candidateDigest)
    ) {
      const updated = await PasswordResetChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          challengeTokenHash: tokenHash,
          expiresAt: { $gt: now },
          otpExpiresAt: { $gt: now },
          attempts: { $lt: 5 },
        },
        { $inc: { attempts: 1 } },
        { new: true }
      );
      return res.status(400).json({
        success: false,
        message: "That code is invalid or has expired.",
        ...(updated ? { attemptsRemaining: Math.max(0, 5 - updated.attempts) } : {}),
      });
    }

    const resetToken = createChallengeToken();
    const resetTokenDigest = hashToken(resetToken);
    const session = await mongoose.startSession();
    let verified = false;
    try {
      await session.withTransaction(async () => {
        const result = await PasswordResetChallenge.findOneAndUpdate(
          {
            _id: challenge._id,
            challengeTokenHash: tokenHash,
            otpDigest: candidateDigest,
            user: challenge.user,
            attempts: { $lt: 5 },
            otpExpiresAt: { $gt: now },
            expiresAt: { $gt: now },
            consumedAt: { $exists: false },
          },
          {
            $set: {
              verifiedAt: now,
              resetTokenDigest,
              resetTokenExpiresAt: new Date(now.getTime() + resetTokenLifetimeMs),
            },
            $unset: { otpDigest: "" },
          },
          { new: true, session }
        );
        if (!result) return;
        verified = true;
      });
    } finally {
      await session.endSession();
    }
    if (!verified) return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    return res.json({ success: true, message: "Email verified. Choose a new password.", resetToken });
  } catch (error) {
    return otpErrorResponse(res, error, "Password reset OTP verification");
  }
};

const clearAuthCookies = (res) => {
  const options = {
    httpOnly: true,
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    secure: process.env.NODE_ENV === "production",
  };
  res.clearCookie("letsrento_session", options);
  res.clearCookie("letsrento_refresh", options);
};

const resetPassword = async (req, res) => {
  const body = req.body || {};
  const resetToken = String(body.resetToken || "");
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");
  if (resetToken.length < 30 || resetToken.length > 200) {
    return res.status(400).json({ success: false, message: "Password reset session is invalid or expired." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ success: false, message: "Password must be between 8 and 128 characters." });
  }
  if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Passwords do not match." });

  const now = new Date();
  const resetTokenDigest = hashToken(resetToken);
  const session = await mongoose.startSession();
  let resetSucceeded = false;
  try {
    await session.withTransaction(async () => {
      const challenge = await PasswordResetChallenge.findOneAndUpdate(
        {
          resetTokenDigest,
          resetTokenExpiresAt: { $gt: now },
          consumedAt: { $exists: false },
        },
        { $set: { consumedAt: now }, $unset: { resetTokenDigest: "" } },
        { new: true, session }
      );
      if (!challenge?.user) return;
      const user = await User.findById(challenge.user).session(session);
      if (!user) return;
      user.password = await bcrypt.hash(password, 12);
      user.sessionVersion = (user.sessionVersion || 0) + 1;
      user.refreshTokenHash = undefined;
      await user.save({ session });
      await RefreshSession.deleteMany({ userId: user._id }, { session });
      resetSucceeded = true;
    });
  } catch (error) {
    await session.endSession();
    return otpErrorResponse(res, error, "Password reset");
  }
  await session.endSession();
  if (!resetSucceeded) return res.status(400).json({ success: false, message: "Password reset session is invalid or expired." });
  clearAuthCookies(res);
  return res.json({ success: true, message: "Password updated. Please log in with your new password." });
};

module.exports = {
  sendEmailOtp,
  verifyEmailOtp,
  resendEmailOtp,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
};
