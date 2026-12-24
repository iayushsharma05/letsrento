const bcrypt = require("bcryptjs");
const { OAuth2Client } = require("google-auth-library");
const validator = require("validator");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const WhatsAppOtpChallenge = require("../models/WhatsAppOtpChallenge");
const Notification = require("../models/Notification");
const authController = require("./auth.controller");
const { normalizeIndianPhone, validateContact, verifiedPhoneFilters } = require("../validations/profile");
const whatsappOtpService = require("../services/whatsappOtp.service");
const whatsappAuthService = require("../services/whatsappAuth.service");
const { publishUpdate } = require("../services/live.service");

const otpLifetimeMs = 5 * 60 * 1000;
const resendCooldownMs = 60 * 1000;
const phoneChangeAuthAgeMs = 5 * 60 * 1000;
const pendingLifetimeMs = 30 * 60 * 1000;
const shortTokenLifetimeMs = 10 * 60 * 1000;

const findVerifiedPhoneUser = (phone) => User.findOne({
  isPhoneVerified: true,
  $or: verifiedPhoneFilters(phone),
});

const registrationConflict = async ({ email, username, phone }) => {
  let query = User.findOne({
    $or: [
      { email },
      { username },
      { isPhoneVerified: true, $or: verifiedPhoneFilters(phone) },
    ],
  });
  if (query && typeof query.select === "function") query = query.select("email username phone mobile whatsappPhone");
  const user = await query;
  if (!user) return null;
  if (user.email === email) return "An account already uses this email.";
  if (user.username === username) return "This username is already registered.";
  return "This mobile number is already verified on another account.";
};

const startManualRegistration = async (req, res) => {
  const body = req.body || {};
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const contact = validateContact(body);
  if (body.terms !== true) return res.status(400).json({ success: false, message: "Accept the terms to create an account." });
  if (!firstName || firstName.length > 50 || !lastName || lastName.length > 50) {
    return res.status(400).json({ success: false, message: "Enter a first and last name (up to 50 characters each)." });
  }
  if (!validator.isEmail(email) || email.length > 254) {
    return res.status(400).json({ success: false, message: "Enter a valid email address." });
  }
  if (contact.error) return res.status(400).json({ success: false, message: contact.error });

  try {
    const duplicate = await registrationConflict({ email, username: contact.username, phone: contact.phone });
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });

    const now = new Date();
    const pendingUsername = await PendingRegistration.findOne({
      username: contact.username,
      email: { $ne: email },
      expiresAt: { $gt: now },
    }).select("_id");
    if (pendingUsername) return res.status(409).json({ success: false, message: "This username is already being used in another registration." });

    const previous = await PendingRegistration.findOne({ email }).select("_id registrationType");
    if (previous?.registrationType === "google") {
      return res.status(409).json({ success: false, message: "This email is already being used for Google registration." });
    }
    if (previous) await WhatsAppOtpChallenge.deleteMany({ pendingRegistrationId: previous._id });

    const registrationChallengeToken = whatsappAuthService.createChallengeToken();
    const challengeTokenHash = whatsappAuthService.hashToken(registrationChallengeToken);
    const pending = await PendingRegistration.findOneAndUpdate(
      { email },
      {
        $set: {
          email,
          registrationType: "manual",
          firstName,
          lastName,
          username: contact.username,
          phone: contact.phone,
          challengeTokenHash,
          expiresAt: new Date(now.getTime() + pendingLifetimeMs),
        },
        $unset: {
          passwordHash: "",
          otpDigest: "",
          otpExpiresAt: "",
          emailVerifiedAt: "",
          phoneVerifiedAt: "",
          registrationTokenHash: "",
          registrationTokenExpiresAt: "",
          consumedAt: "",
        },
      },
      { returnDocument: "after", upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    const result = await sendChallenge({
      phone: contact.phone,
      purpose: "registration",
      pendingRegistrationId: pending._id,
      req,
      res,
    });
    if (res.statusCode !== 202) {
      await PendingRegistration.deleteOne({ _id: pending._id, challengeTokenHash });
    }
    return result;
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "An account with these details already exists. Please log in." });
    return sendFailure(res, error, "Manual registration");
  }
};

const sendFailure = (res, error, operation) => {
  if (error?.name === "OtpConfigurationError") {
    return res.status(503).json({ success: false, message: "WhatsApp verification is not configured on the server." });
  }
  if (error?.status === 429) {
    return res.status(429).json({ success: false, message: "WhatsApp is temporarily rate limiting requests. Try again later." });
  }
  if (error?.status === 400 && /not registered on whatsapp/i.test(error.providerMessage || "")) {
    return res.status(400).json({
      success: false,
      message: "WhatsApp could not deliver a code to this number. Confirm the number is active on WhatsApp and try again.",
    });
  }
  console.error(`${operation} failed:`, {
    name: error?.name || "Error",
    status: Number.isInteger(error?.status) ? error.status : undefined,
    code: typeof error?.cause?.code === "string" ? error.cause.code : undefined,
  });
  return res.status(503).json({ success: false, message: "WhatsApp verification is temporarily unavailable. Please try again." });
};

const rateLimited = (res, action) => res.status(429).json({
  success: false,
  message: action === "verify"
    ? "Too many verification attempts. Please try again later."
    : "Too many verification codes requested. Please try again later.",
});

const sendChallenge = async ({
  phone,
  purpose,
  userId,
  pendingRegistrationId,
  verificationSessionId,
  req,
  res,
  deliver = true,
}) => {
  if (!await whatsappAuthService.enforceWhatsAppSendLimits(phone, req.ip)) return rateLimited(res, "send");

  const now = new Date();
  const challengeToken = whatsappAuthService.createChallengeToken();
  const challengeTokenHash = whatsappAuthService.hashToken(challengeToken);
  let challenge;
  try {
    challenge = await WhatsAppOtpChallenge.findOneAndUpdate(
      { phone, resendAfter: { $lte: now } },
      {
        $set: {
          purpose,
          userId: userId || null,
          pendingRegistrationId: pendingRegistrationId || null,
          verificationSessionId: verificationSessionId || null,
          challengeTokenHash,
          attempts: 0,
          resendAfter: new Date(now.getTime() + resendCooldownMs),
          expiresAt: new Date(now.getTime() + otpLifetimeMs),
        },
        $unset: {
          verifiedAt: "",
          consumedAt: "",
          resetTokenDigest: "",
          resetTokenExpiresAt: "",
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await WhatsAppOtpChallenge.findOne({ phone });
      const seconds = Math.max(1, Math.ceil(((existing?.resendAfter?.getTime() || now.getTime()) - now.getTime()) / 1000));
      return res.status(429).json({ success: false, message: `Wait ${seconds} seconds before requesting another code.` });
    }
    throw error;
  }

  if (deliver) {
    try {
      await whatsappOtpService.sendWhatsAppOTP(phone);
    } catch (error) {
      await WhatsAppOtpChallenge.deleteOne({ _id: challenge._id, challengeTokenHash });
      return sendFailure(res, error, "WhatsApp OTP delivery");
    }
  }

  return res.status(202).json({
    success: true,
    message: "If this number can be used, a WhatsApp verification code has been sent.",
    challengeToken,
    resendAfterSeconds: 60,
  });
};

const sendWhatsAppOtp = async (req, res) => {
  const purpose = req.body?.purpose;
  const phone = normalizeIndianPhone(req.body?.phone);
  if (!["mobile_login", "registration", "account_verification", "google_phone_verification", "google_registration", "forgot_password"].includes(purpose)) {
    return res.status(400).json({ success: false, message: "Choose a valid mobile verification action." });
  }
  if (!phone) return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });

  try {
    if (purpose === "registration") {
      const token = String(req.body?.registrationChallengeToken || "");
      if (token.length < 30 || token.length > 200) {
        return res.status(400).json({ success: false, message: "The registration verification is invalid. Start again." });
      }
      const pending = await PendingRegistration.findOne({
        challengeTokenHash: whatsappAuthService.hashToken(token),
        registrationType: "manual",
        expiresAt: { $gt: new Date() },
      }).select("_id phone");
      if (!pending || pending.phone !== phone) {
        return res.status(400).json({ success: false, message: "The registration verification is invalid or expired. Start again." });
      }
      return await sendChallenge({ phone, purpose, pendingRegistrationId: pending._id, req, res });
    }

    if (purpose === "account_verification" || purpose === "google_phone_verification") {
      const user = await User.findById(req.phoneVerification.userId).select("role");
      if (!user || user.role === "admin") {
        return res.status(403).json({ success: false, message: "This account cannot use mobile verification." });
      }
      return await sendChallenge({
        phone,
        purpose,
        userId: user._id,
        verificationSessionId: req.phoneVerification.jti,
        req,
        res,
      });
    }

    if (purpose === "google_registration") {
      const token = String(req.body?.registrationChallengeToken || "");
      const pending = await PendingRegistration.findOne({
        challengeTokenHash: whatsappAuthService.hashToken(token),
        registrationType: "google",
        expiresAt: { $gt: new Date() },
        consumedAt: { $exists: false },
      });
      if (!pending) {
        return res.status(400).json({ success: false, message: "The Google registration session is invalid or expired. Start again." });
      }
      if (pending.phone && pending.phone !== phone) {
        await WhatsAppOtpChallenge.deleteMany({ pendingRegistrationId: pending._id });
      }
      pending.phone = phone;
      await pending.save();
      return await sendChallenge({
        phone,
        purpose,
        pendingRegistrationId: pending._id,
        req,
        res,
      });
    }

    if (purpose === "mobile_login") {
      const user = await findVerifiedPhoneUser(phone);
      return await sendChallenge({
        phone,
        purpose,
        userId: user && user.role !== "admin" ? user._id : null,
        req,
        res,
        deliver: Boolean(user && user.role !== "admin"),
      });
    }

    const user = await findVerifiedPhoneUser(phone);
    return await sendChallenge({
      phone,
      purpose,
      userId: user?._id || null,
      req,
      res,
      deliver: Boolean(user && user.password),
    });
  } catch (error) {
    return sendFailure(res, error, "WhatsApp OTP request");
  }
};

const resendWhatsAppOtp = async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || "");
  if (challengeToken.length < 30 || challengeToken.length > 200) {
    return res.status(400).json({ success: false, message: "The verification session is invalid. Start again." });
  }
  try {
    const tokenHash = whatsappAuthService.hashToken(challengeToken);
    const now = new Date();
    const current = await WhatsAppOtpChallenge.findOne({
      challengeTokenHash: tokenHash,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
      verifiedAt: { $exists: false },
    });
    if (!current) return res.status(400).json({ success: false, message: "This verification has expired. Start again." });
    if (req.body?.purpose && req.body.purpose !== current.purpose) {
      return res.status(400).json({ success: false, message: "This verification session is invalid." });
    }
    if (["account_verification", "google_phone_verification"].includes(current.purpose) &&
        (String(current.userId) !== String(req.phoneVerification?.userId) ||
         current.verificationSessionId !== req.phoneVerification?.jti)) {
      return res.status(401).json({ success: false, message: "Phone verification session is invalid. Sign in again." });
    }
    if (current.purpose === "phone_change" && String(current.userId) !== String(req.auth?.userId)) {
      return res.status(401).json({ success: false, message: "Authentication is required to change this number." });
    }
    if (!await whatsappAuthService.enforceWhatsAppSendLimits(current.phone, req.ip)) return rateLimited(res, "send");
    if (current.resendAfter > now) {
      const seconds = Math.max(1, Math.ceil((current.resendAfter.getTime() - now.getTime()) / 1000));
      return res.status(429).json({ success: false, message: `Wait ${seconds} seconds before requesting another code.` });
    }

    const updated = await WhatsAppOtpChallenge.findOneAndUpdate(
      {
        _id: current._id,
        challengeTokenHash: tokenHash,
        resendAfter: { $lte: now },
        expiresAt: { $gt: now },
        consumedAt: { $exists: false },
        verifiedAt: { $exists: false },
      },
      {
        $set: {
          attempts: 0,
          resendAfter: new Date(now.getTime() + resendCooldownMs),
          expiresAt: new Date(now.getTime() + otpLifetimeMs),
        },
      },
      { returnDocument: "after" }
    );
    if (!updated) return res.status(409).json({ success: false, message: "The verification request changed. Try again." });
    const shouldDeliver = !["mobile_login", "forgot_password"].includes(updated.purpose) || Boolean(updated.userId);
    if (shouldDeliver) {
      try {
        await whatsappOtpService.sendWhatsAppOTP(updated.phone);
      } catch (error) {
        return sendFailure(res, error, "WhatsApp OTP resend");
      }
    }
    return res.json({ success: true, message: "A new WhatsApp verification code has been sent.", resendAfterSeconds: 60 });
  } catch (error) {
    return sendFailure(res, error, "WhatsApp OTP resend");
  }
};

const verifiedPhoneConflict = (phone, excludeUserId) => User.findOne({
  isPhoneVerified: true,
  $or: verifiedPhoneFilters(phone),
  ...(excludeUserId ? { _id: { $ne: excludeUserId } } : {}),
}).select("_id");

const consumeChallenge = (challenge, tokenHash, now, session) => WhatsAppOtpChallenge.findOneAndUpdate(
  {
    _id: challenge._id,
    challengeTokenHash: tokenHash,
    attempts: { $lt: 5 },
    expiresAt: { $gt: now },
    consumedAt: { $exists: false },
    verifiedAt: { $exists: false },
  },
  { $set: { consumedAt: now, verifiedAt: now } },
  { returnDocument: "after", session }
);

const updateIncorrectAttempt = async (challenge, tokenHash, now) => {
  const updated = await WhatsAppOtpChallenge.findOneAndUpdate(
    {
      _id: challenge._id,
      challengeTokenHash: tokenHash,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
      verifiedAt: { $exists: false },
      attempts: { $lt: 5 },
    },
    { $inc: { attempts: 1 } },
    { returnDocument: "after" }
  );
  if (!updated) return { code: 423, message: "Too many incorrect codes. Request a new verification code." };
  return {
    code: 400,
    message: "That code is incorrect.",
    attemptsRemaining: Math.max(0, 5 - updated.attempts),
  };
};

const verifyProviderCode = async (phone, otp) => {
  if (!/^\d{6}$/.test(otp)) return false;
  try {
    return await whatsappOtpService.verifyWhatsAppOTP(phone, otp);
  } catch (error) {
    if ([400, 422].includes(error?.status)) return false;
    if (error?.status === 404) {
      const expired = new Error("WhatsApp code has expired.");
      expired.name = "OtpExpiredError";
      throw expired;
    }
    throw error;
  }
};

const completeRegistrationVerification = async (challenge, tokenHash, now) => {
  const consumed = await consumeChallenge(challenge, tokenHash, now);
  if (!consumed) return {};
  const registrationToken = whatsappAuthService.createChallengeToken();
  const pending = await PendingRegistration.findOneAndUpdate(
    {
      _id: challenge.pendingRegistrationId,
      registrationType: "manual",
      phone: challenge.phone,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
    },
    {
      $set: {
        phoneVerifiedAt: now,
        registrationTokenHash: whatsappAuthService.hashToken(registrationToken),
        registrationTokenExpiresAt: new Date(now.getTime() + shortTokenLifetimeMs),
      },
      $unset: { challengeTokenHash: "" },
    },
    { returnDocument: "after" }
  );
  return { pending, registrationToken };
};

const completeManualRegistration = async (req, res) => {
  const body = req.body || {};
  const registrationToken = String(body.registrationToken || "");
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");
  if (registrationToken.length < 30 || registrationToken.length > 200) {
    return res.status(400).json({ success: false, message: "Registration verification is invalid or expired." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ success: false, message: "Password must be between 8 and 128 characters." });
  }
  if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Passwords do not match." });

  try {
    const tokenHash = whatsappAuthService.hashToken(registrationToken);
    const existing = await PendingRegistration.findOne({
      registrationType: "manual",
      registrationTokenHash: tokenHash,
      registrationTokenExpiresAt: { $gt: new Date() },
      phoneVerifiedAt: { $type: "date" },
      consumedAt: { $exists: false },
    });
    if (!existing) return res.status(400).json({ success: false, message: "Registration verification is invalid or expired." });

    const duplicate = await registrationConflict({
      email: existing.email,
      username: existing.username,
      phone: existing.phone,
    });
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });

    const passwordHash = await bcrypt.hash(password, 12);
    const now = new Date();
    const pending = await PendingRegistration.findOneAndUpdate(
      {
        _id: existing._id,
        registrationTokenHash: tokenHash,
        registrationTokenExpiresAt: { $gt: now },
        phoneVerifiedAt: { $type: "date" },
        consumedAt: { $exists: false },
      },
      {
        $set: { consumedAt: now, passwordHash },
        $unset: { registrationTokenHash: "", registrationTokenExpiresAt: "" },
      },
      { returnDocument: "after" }
    );
    if (!pending) return res.status(400).json({ success: false, message: "Registration verification is invalid or already used." });

    const user = new User({
      firstName: pending.firstName,
      lastName: pending.lastName,
      username: pending.username,
      email: pending.email,
      phone: pending.phone,
      mobile: pending.phone,
      isPhoneVerified: true,
      phoneVerifiedAt: pending.phoneVerifiedAt,
      whatsappPhone: pending.phone,
      whatsappPhoneVerifiedAt: pending.phoneVerifiedAt,
      password: passwordHash,
      authenticationProviders: ["password", "whatsapp"],
      isVerified: false,
      role: null,
    });
    await user.save();
    await PendingRegistration.deleteOne({ _id: pending._id });
    const tokens = await authController.issueSession(user, res);
    return res.status(201).json({
      success: true,
      message: "Your account has been created.",
      token: tokens.accessToken,
      user: authController.publicUser(user),
      needsProfile: true,
      redirectTo: "/complete-profile",
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "An account with these details already exists. Please log in." });
    console.error("Manual registration completion failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not create your account. Please try again." });
  }
};

const completeGoogleRegistration = async (challenge, tokenHash, now) => {
  const consumed = await consumeChallenge(challenge, tokenHash, now);
  if (!consumed) return null;
  const pending = await PendingRegistration.findOneAndUpdate(
    {
      _id: challenge.pendingRegistrationId,
      registrationType: "google",
      phone: challenge.phone,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
    },
    { $set: { phoneVerifiedAt: now, consumedAt: now }, $unset: { challengeTokenHash: "" } },
    { returnDocument: "after" }
  );
  if (!pending) return null;

  const user = new User({
    firstName: pending.firstName || "",
    lastName: pending.lastName || "",
    email: pending.email,
    googleId: pending.googleId,
    profilePicture: pending.profilePicture || "",
    phone: pending.phone,
    mobile: pending.phone,
    isPhoneVerified: true,
    phoneVerifiedAt: pending.phoneVerifiedAt,
    whatsappPhone: pending.phone,
    whatsappPhoneVerifiedAt: pending.phoneVerifiedAt,
    authenticationProviders: ["google", "whatsapp"],
    isVerified: true,
    role: null,
  });
  await user.save();
  await PendingRegistration.deleteOne({ _id: pending._id });
  return user;
};

const startPasswordReset = async (req, res) => {
  const phone = normalizeIndianPhone(req.body?.phone);
  if (!phone) return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });
  try {
    const user = await findVerifiedPhoneUser(phone);
    const eligibleUser = user && user.role !== "admin" ? user : null;
    return await sendChallenge({
      phone,
      purpose: "forgot_password",
      userId: eligibleUser?._id || null,
      req,
      res,
      deliver: Boolean(eligibleUser),
    });
  } catch (error) {
    return sendFailure(res, error, "WhatsApp password reset request");
  }
};

const verifyPasswordReset = async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || "");
  const otp = String(req.body?.otp || "").trim();
  if (challengeToken.length < 30 || challengeToken.length > 200 || !otp) {
    return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
  }
  try {
    const tokenHash = whatsappAuthService.hashToken(challengeToken);
    const now = new Date();
    const challenge = await WhatsAppOtpChallenge.findOne({
      challengeTokenHash: tokenHash,
      purpose: "forgot_password",
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
      verifiedAt: { $exists: false },
    });
    if (!challenge || challenge.attempts >= 5 || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    }
    if (!await whatsappAuthService.enforceWhatsAppVerifyLimits(challenge.phone, req.ip)) return rateLimited(res, "verify");
    const verified = await verifyProviderCode(challenge.phone, otp);
    if (!verified) {
      const failure = await updateIncorrectAttempt(challenge, tokenHash, now);
      return res.status(failure.code).json({ success: false, message: "That code is invalid or has expired." });
    }
    if (!challenge.userId) {
      await consumeChallenge(challenge, tokenHash, now);
      return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    }

    const resetToken = whatsappAuthService.createChallengeToken();
    const resetTokenExpiresAt = new Date(now.getTime() + shortTokenLifetimeMs);
    const updated = await WhatsAppOtpChallenge.findOneAndUpdate(
      {
        _id: challenge._id,
        challengeTokenHash: tokenHash,
        purpose: "forgot_password",
        userId: challenge.userId,
        attempts: { $lt: 5 },
        expiresAt: { $gt: now },
        consumedAt: { $exists: false },
        verifiedAt: { $exists: false },
      },
      {
        $set: {
          verifiedAt: now,
          resetTokenDigest: whatsappAuthService.hashToken(resetToken),
          resetTokenExpiresAt,
          expiresAt: resetTokenExpiresAt,
        },
      },
      { returnDocument: "after" }
    );
    if (!updated) return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    return res.json({ success: true, message: "Mobile number verified. Choose a new password.", resetToken });
  } catch (error) {
    if (error?.name === "OtpExpiredError") return res.status(400).json({ success: false, message: "That code is invalid or has expired." });
    return sendFailure(res, error, "WhatsApp password reset verification");
  }
};

const completePasswordReset = async (req, res) => {
  const body = req.body || {};
  const resetToken = String(body.resetToken || "");
  const password = String(body.password || body.newPassword || "");
  const confirmPassword = String(body.confirmPassword || body.confirmNewPassword || "");
  if (resetToken.length < 30 || resetToken.length > 200) {
    return res.status(400).json({ success: false, message: "Password reset session is invalid or expired." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ success: false, message: "Password must be between 8 and 128 characters." });
  }
  if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Passwords do not match." });

  try {
    const now = new Date();
    const resetTokenDigest = whatsappAuthService.hashToken(resetToken);
    const challenge = await WhatsAppOtpChallenge.findOneAndUpdate(
      {
        purpose: "forgot_password",
        resetTokenDigest,
        resetTokenExpiresAt: { $gt: now },
        consumedAt: { $exists: false },
        userId: { $ne: null },
      },
      { $set: { consumedAt: now }, $unset: { resetTokenDigest: "", resetTokenExpiresAt: "" } },
      { returnDocument: "after" }
    );
    if (!challenge?.userId) return res.status(400).json({ success: false, message: "Password reset session is invalid or expired." });

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.findOneAndUpdate(
      { _id: challenge.userId },
      {
        $set: { password: passwordHash },
        $addToSet: { authenticationProviders: "password" },
        $inc: { sessionVersion: 1 },
        $unset: { refreshTokenHash: "" },
      },
      { returnDocument: "after", runValidators: true }
    );
    if (!user) return res.status(400).json({ success: false, message: "Password reset session is invalid or expired." });
    await RefreshSession.deleteMany({ userId: user._id });
    const cookieOptions = authController.sessionCookieOptions;
    res.clearCookie("letsrento_session", cookieOptions);
    res.clearCookie("letsrento_refresh", cookieOptions);
    res.clearCookie("letsrento_csrf", {
      httpOnly: false,
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      secure: process.env.NODE_ENV === "production",
    });
    return res.json({ success: true, message: "Password updated. Sign in with your new password." });
  } catch (error) {
    console.error("WhatsApp password reset failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not reset your password. Please try again." });
  }
};

const verifyAccountPhone = async (challenge, tokenHash, now, req) => {
  if (
    String(challenge.userId) !== String(req.phoneVerification?.userId) ||
    challenge.verificationSessionId !== req.phoneVerification?.jti
  ) return { error: { code: 401, message: "Phone verification session is invalid. Sign in again." } };

  if (await verifiedPhoneConflict(challenge.phone, challenge.userId)) {
    return { error: { code: 409, message: "This mobile number is already verified on another account." } };
  }
  const consumed = await consumeChallenge(challenge, tokenHash, now);
  if (!consumed) return {};
  const user = await User.findOneAndUpdate(
    { _id: challenge.userId, isPhoneVerified: { $ne: true } },
    {
      $set: {
        phone: challenge.phone,
        mobile: challenge.phone,
        isPhoneVerified: true,
        phoneVerificationDeferred: false,
        phoneVerifiedAt: now,
        whatsappPhone: challenge.phone,
        whatsappPhoneVerifiedAt: now,
      },
      $addToSet: { authenticationProviders: "whatsapp" },
      $inc: { sessionVersion: 1 },
    },
    { returnDocument: "after", runValidators: true }
  );
  if (user) await RefreshSession.deleteMany({ userId: user._id });
  return { user };
};

const verifyPhoneChange = async (challenge, tokenHash, now, req) => {
  if (String(challenge.userId) !== String(req.auth?.userId)) {
    return { error: { code: 401, message: "Authentication is required to change this number." } };
  }
  if (await verifiedPhoneConflict(challenge.phone, challenge.userId)) {
    return { error: { code: 409, message: "This mobile number is already verified on another account." } };
  }

  const consumed = await consumeChallenge(challenge, tokenHash, now);
  if (!consumed) return {};
  const user = await User.findOneAndUpdate(
    { _id: challenge.userId, isPhoneVerified: true },
    {
      $set: {
        phone: challenge.phone,
        mobile: challenge.phone,
        phoneVerifiedAt: now,
        whatsappPhone: challenge.phone,
        whatsappPhoneVerifiedAt: now,
      },
      $inc: { sessionVersion: 1 },
    },
    { returnDocument: "after", runValidators: true }
  );
  if (user) await RefreshSession.deleteMany({ userId: user._id });
  if (user) {
    try {
      await Notification.create({
        recipient: user._id,
        actor: user._id,
        type: "account_security",
        text: "Your verified mobile number was changed. If you did not make this change, contact LetsRento support.",
      });
      publishUpdate(user._id, "account_security");
    } catch (error) {
      console.error("Phone-change notification failed:", error?.name || "Error");
    }
  }
  return { user };
};

const verifyWhatsAppOtp = async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || "");
  const otp = String(req.body?.otp || "").trim();
  if (challengeToken.length < 30 || challengeToken.length > 200 || !otp) {
    return res.status(400).json({ success: false, message: "Enter the six-digit code sent to WhatsApp." });
  }
  try {
    const tokenHash = whatsappAuthService.hashToken(challengeToken);
    const now = new Date();
    const challenge = await WhatsAppOtpChallenge.findOne({
      challengeTokenHash: tokenHash,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
      verifiedAt: { $exists: false },
    });
    if (!challenge || challenge.attempts >= 5) {
      return res.status(400).json({ success: false, message: "This code has expired or has already been used. Request a new code." });
    }
    if (req.body?.purpose && req.body.purpose !== challenge.purpose) {
      return res.status(400).json({ success: false, message: "This verification session is invalid." });
    }
    if (["account_verification", "google_phone_verification"].includes(challenge.purpose) &&
        (String(challenge.userId) !== String(req.phoneVerification?.userId) ||
         challenge.verificationSessionId !== req.phoneVerification?.jti)) {
      return res.status(401).json({ success: false, message: "Phone verification session is invalid. Sign in again." });
    }
    if (challenge.purpose === "phone_change" && String(challenge.userId) !== String(req.auth?.userId)) {
      return res.status(401).json({ success: false, message: "Authentication is required to change this number." });
    }
    if (challenge.purpose === "registration" && !challenge.pendingRegistrationId) {
      return res.status(400).json({ success: false, message: "Registration verification has expired. Start again." });
    }
    if (challenge.purpose === "google_registration") {
      const pending = await PendingRegistration.findOne({
        _id: challenge.pendingRegistrationId,
        registrationType: "google",
        phone: challenge.phone,
        expiresAt: { $gt: now },
        consumedAt: { $exists: false },
      });
      if (!pending) return res.status(400).json({ success: false, message: "Google registration verification has expired. Start again." });
    }
    if (!await whatsappAuthService.enforceWhatsAppVerifyLimits(challenge.phone, req.ip)) return rateLimited(res, "verify");

    let verified;
    try {
      verified = await verifyProviderCode(challenge.phone, otp);
    } catch (error) {
      if (error?.name === "OtpExpiredError") {
        return res.status(400).json({ success: false, message: "This code has expired. Request a new one." });
      }
      return sendFailure(res, error, "WhatsApp OTP verification");
    }
    if (!verified) {
      const failure = await updateIncorrectAttempt(challenge, tokenHash, now);
      return res.status(failure.code).json({
        success: false,
        message: failure.message,
        ...(failure.attemptsRemaining === undefined ? {} : { attemptsRemaining: failure.attemptsRemaining }),
      });
    }

    if (challenge.purpose === "registration") {
      if (!challenge.pendingRegistrationId) return res.status(400).json({ success: false, message: "Registration verification has expired. Start again." });
      const result = await completeRegistrationVerification(challenge, tokenHash, now);
      if (!result.pending) {
        return res.status(400).json({ success: false, message: "This registration verification has expired or was already used." });
      }
      return res.json({
        success: true,
        message: "Mobile number verified. Create a password to finish registration.",
        phoneVerified: true,
        requiresPasswordCreation: true,
        registrationToken: result.registrationToken,
      });
    }

    if (challenge.purpose === "google_registration") {
      const user = await completeGoogleRegistration(challenge, tokenHash, now);
      if (!user) return res.status(400).json({ success: false, message: "This Google registration was already used or expired." });
      const tokens = await authController.issueSession(user, res);
      return res.status(201).json({
        success: true,
        message: "Your Google account is ready.",
        token: tokens.accessToken,
        user: authController.publicUser(user),
        needsProfile: true,
        redirectTo: "/complete-profile",
      });
    }

    if (["account_verification", "google_phone_verification"].includes(challenge.purpose)) {
      if (!req.phoneVerification) {
        return res.status(401).json({ success: false, message: "Phone verification session is required." });
      }
      const result = await verifyAccountPhone(challenge, tokenHash, now, req);
      if (result.error) return res.status(result.error.code).json({ success: false, message: result.error.message });
      if (!result.user) return res.status(400).json({ success: false, message: "This verification was already used or expired." });
      const tokens = await authController.issueSession(result.user, res);
      const { needsProfile, redirectTo } = authController.publicUser(result.user).profileComplete
        ? { needsProfile: false, redirectTo: result.user.activeRole === "owner" ? "/seller" : result.user.activeRole === "tenant" ? "/buyer" : "/choose-role" }
        : { needsProfile: true, redirectTo: "/complete-profile" };
      return res.json({
        success: true,
        message: "Mobile number verified. You are signed in.",
        token: tokens.accessToken,
        user: authController.publicUser(result.user),
        needsProfile,
        redirectTo,
      });
    }

    if (challenge.purpose === "phone_change") {
      const result = await verifyPhoneChange(challenge, tokenHash, now, req);
      if (result.error) return res.status(result.error.code).json({ success: false, message: result.error.message });
      if (!result.user) return res.status(400).json({ success: false, message: "This verification was already used or expired." });
      const tokens = await authController.issueSession(result.user, res);
      return res.json({
        success: true,
        message: "Your mobile number was updated. Other sessions have been signed out.",
        token: tokens.accessToken,
        user: authController.publicUser(result.user),
        needsProfile: false,
        redirectTo: "/profile",
      });
    }

    if (challenge.purpose === "mobile_login") {
      const user = challenge.userId
        ? await User.findOne({
          _id: challenge.userId,
          isPhoneVerified: true,
          $or: verifiedPhoneFilters(challenge.phone),
        })
        : null;
      const consumed = await consumeChallenge(challenge, tokenHash, now);
      if (!consumed) return res.status(400).json({ success: false, message: "This code has expired or has already been used." });
      if (!user || user.role === "admin") {
        return res.status(401).json({ success: false, message: "That code could not be used to sign in." });
      }
      if (!user.authenticationProviders?.includes("whatsapp")) {
        user.authenticationProviders = [...(user.authenticationProviders || []), "whatsapp"];
        await user.save();
      }
      const tokens = await authController.issueSession(user, res);
      const account = authController.publicUser(user);
      return res.json({
        success: true,
        message: "Welcome back!",
        token: tokens.accessToken,
        user: account,
        needsProfile: !account.profileComplete,
        redirectTo: !account.profileComplete ? "/complete-profile" : user.activeRole === "owner" ? "/seller" : user.activeRole === "tenant" ? "/buyer" : "/choose-role",
      });
    }

    return res.status(400).json({ success: false, message: "This verification session is invalid." });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: "This mobile number is already verified on another account." });
    }
    console.error("WhatsApp OTP verification failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not verify this code. Please try again." });
  }
};

const reauthenticateUser = async (user, body, auth) => {
  if (user.password) {
    const password = String(body.password || "");
    if (password && await bcrypt.compare(password, user.password)) return true;
  }
  if (user.googleId && user.authenticationProviders?.includes("google")) {
    const credential = String(body.googleCredential || "");
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (credential && clientId) {
      try {
        const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: credential, audience: clientId });
        if (ticket.getPayload()?.sub === user.googleId) return true;
      } catch {
        return false;
      }
    }
  }
  const authenticatedAt = Number(auth?.authTime || 0);
  return authenticatedAt > 0 && Date.now() - authenticatedAt >= 0 && Date.now() - authenticatedAt <= phoneChangeAuthAgeMs;
};

const startPhoneChange = async (req, res) => {
  const phone = normalizeIndianPhone(req.body?.phone);
  if (!phone) return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });
  try {
    const user = await User.findById(req.auth.userId);
    if (!user || user.role === "admin") {
      return res.status(403).json({ success: false, message: "This account cannot change its mobile number here." });
    }
    if (!user.isPhoneVerified) return res.status(403).json({ success: false, message: "Verify your current mobile number before changing it." });
    if (normalizeIndianPhone(user.phone || user.mobile) === phone) {
      return res.status(400).json({ success: false, message: "Enter a different mobile number." });
    }
    if (!await reauthenticateUser(user, req.body || {}, req.auth)) {
      return res.status(401).json({ success: false, message: "Reauthenticate with your password or Google account before changing your number." });
    }
    return await sendChallenge({ phone, purpose: "phone_change", userId: user._id, req, res });
  } catch (error) {
    return sendFailure(res, error, "Phone change request");
  }
};

module.exports = {
  startManualRegistration,
  completeManualRegistration,
  startPasswordReset,
  verifyPasswordReset,
  completePasswordReset,
  sendWhatsAppOtp,
  verifyWhatsAppOtp,
  resendWhatsAppOtp,
  startPhoneChange,
};
