const bcrypt = require("bcryptjs");
const { randomUUID, randomBytes } = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const PendingRegistration = require("../models/PendingRegistration");
const WhatsAppOtpChallenge = require("../models/WhatsAppOtpChallenge");
const { normalizeIndianPhone, validateContact } = require("../validations/profile");
const { createPhoneVerificationToken } = require("../services/phoneVerification.service");
const { hasValidCsrfToken } = require("../services/csrf.service");
const whatsappAuthService = require("../services/whatsappAuth.service");

const publicUser = (user) => {
  const phone = user.phone || user.mobile || "";
  // Older profiles could be saved without a username or phone number.
  const profileComplete = Boolean(user.profileComplete && user.firstName && user.lastName &&
    user.city && !validateContact({ username: user.username, phone }).error);
  const activeRole = user.activeRole || (user.role === "seller" ? "owner" : user.role === "buyer" ? "tenant" : user.role);
  const roles = user.roles?.length
    ? user.roles
    : user.role === "seller" || user.role === "owner"
      ? ["owner"]
      : user.role === "buyer" || user.role === "tenant"
        ? ["tenant"]
        : [];
  return {
    id: user._id,
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    username: user.username || "",
    email: user.email || "",
    isEmailVerified: user.isVerified === true,
    phone,
    isPhoneVerified: user.isPhoneVerified === true,
    phoneVerifiedAt: user.phoneVerifiedAt || null,
    whatsappPhone: user.isPhoneVerified ? (user.phone || user.whatsappPhone || "") : "",
    whatsappPhoneVerified: user.isPhoneVerified === true,
    hasPassword: Boolean(user.password),
    canReauthenticateWithGoogle: Boolean(user.googleId && user.authenticationProviders?.includes("google")),
    canReauthenticateWithWhatsApp: Boolean(user.whatsappPhoneVerifiedAt && user.authenticationProviders?.includes("whatsapp")),
    profilePicture: user.profilePicture || "",
    createdAt: user.createdAt,
    gender: user.gender || "",
    city: user.city || "",
    profileComplete,
    accountVerified: profileComplete && user.isPhoneVerified === true,
    role: activeRole,
    activeRole,
    roles,
  };
};

const sessionCookieOptions = {
  httpOnly: true,
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  secure: process.env.NODE_ENV === "production",
};
const refreshSessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const csrfCookieOptions = {
  httpOnly: false,
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  secure: process.env.NODE_ENV === "production",
};

const clearAuthCookies = (res) => {
  res.clearCookie("letsrento_session", sessionCookieOptions);
  res.clearCookie("letsrento_refresh", sessionCookieOptions);
  res.clearCookie("letsrento_csrf", csrfCookieOptions);
};

const issueSession = async (user, res, existingSessionId, expectedTokenHash, authenticatedAt) => {
  if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET) {
    throw new Error("Token secrets are not configured.");
  }
  const sessionVersion = Number(user.sessionVersion || 0);
  const sessionId = existingSessionId || randomUUID();
  const now = new Date();
  const authenticationTime = Number(authenticatedAt) || now.getTime();
  let refreshExpiresAt = new Date(now.getTime() + refreshSessionLifetimeMs);
  if (existingSessionId) {
    const current = await RefreshSession.findOne({
      userId: user._id,
      sessionId,
      tokenHash: expectedTokenHash,
      expiresAt: { $gt: now },
    });
    if (!current) {
      const error = new Error("Refresh token rotation conflict.");
      error.name = "RefreshRotationError";
      throw error;
    }
    refreshExpiresAt = current.expiresAt;
  }
  const remainingLifetimeSeconds = Math.max(1, Math.floor((refreshExpiresAt.getTime() - now.getTime()) / 1000));
  const accessToken = jwt.sign(
    { userId: user._id.toString(), role: user.activeRole || user.role, sessionVersion, authTime: authenticationTime },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  const refreshToken = jwt.sign(
    { userId: user._id.toString(), type: "refresh", sessionVersion, jti: sessionId, authTime: authenticationTime },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: remainingLifetimeSeconds }
  );
  const tokenHash = await bcrypt.hash(refreshToken, 12);
  if (existingSessionId) {
    const rotated = await RefreshSession.findOneAndUpdate(
      { userId: user._id, sessionId, tokenHash: expectedTokenHash, expiresAt: { $gt: now } },
      { $set: { tokenHash } },
      { returnDocument: "after" }
    );
    if (!rotated) {
      const error = new Error("Refresh token rotation conflict.");
      error.name = "RefreshRotationError";
      throw error;
    }
  } else {
    await RefreshSession.create({ userId: user._id, sessionId, tokenHash, expiresAt: refreshExpiresAt });
  }
  if (user.refreshTokenHash) {
    await User.updateOne({ _id: user._id }, { $unset: { refreshTokenHash: 1 } });
    user.refreshTokenHash = undefined;
  }
  res.cookie("letsrento_session", accessToken, { ...sessionCookieOptions, maxAge: 15 * 60 * 1000 });
  res.cookie("letsrento_refresh", refreshToken, { ...sessionCookieOptions, maxAge: remainingLifetimeSeconds * 1000 });
  const csrfToken = randomBytes(32).toString("base64url");
  res.cookie("letsrento_csrf", csrfToken, { ...csrfCookieOptions, maxAge: remainingLifetimeSeconds * 1000 });
  return { accessToken, refreshToken, csrfToken };
};

const phoneVerificationResponse = (user, res) => res.json({
  success: true,
  verificationRequired: true,
  verificationToken: createPhoneVerificationToken(user),
  user: publicUser(user),
  message: "Verify your mobile number to finish signing in.",
});

const requiresPhoneVerification = (user) => user.role !== "admin" && user.isPhoneVerified !== true;

const redirectForUser = (user) => {
  const needsProfile = !user.firstName || !user.lastName || !user.city;
  const role = user.activeRole || user.role;
  const redirectTo = needsProfile
    ? "/complete-profile"
    : role === "admin"
      ? "/profile"
      : role === "owner" || role === "seller"
        ? "/seller"
        : role === "tenant" || role === "buyer"
          ? "/buyer"
          : "/choose-role";
  return { needsProfile, redirectTo };
};

const login = async (req, res) => {
  try {
    const identifier = String(req.body.identifier || req.body.email || req.body.username || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (/^[+\d\s().-]+$/.test(identifier) && normalizeIndianPhone(identifier)) {
      return res.status(400).json({ success: false, message: "Use the mobile one-time code option to sign in with a phone number." });
    }
    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: "Email/username and password are required." });
    }

    const user = await User.findOne({ $or: [{ email: identifier }, { username: identifier }] });
    if (!user?.password || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ success: false, message: "Invalid email/username or password." });
    }
    if (!user.role && user.activeRole) user.role = user.activeRole;
    if (!user.role) user.role = "buyer";
    if (!user.activeRole && user.role !== "admin") {
      user.activeRole = user.role === "seller" ? "owner" : user.role === "buyer" ? "tenant" : user.role;
    }
    if (!user.authenticationProviders?.includes("password")) {
      user.authenticationProviders = [...(user.authenticationProviders || []), "password"];
    }
    await user.save();
    if (requiresPhoneVerification(user)) {
      clearAuthCookies(res);
      return phoneVerificationResponse(user, res);
    }
    const tokens = await issueSession(user, res);
    const { needsProfile, redirectTo } = redirectForUser(user);
    return res.json({
      success: true,
      message: "Welcome back!",
      token: tokens.accessToken,
      user: publicUser(user),
      needsProfile,
      redirectTo,
    });
  } catch (error) {
    console.error("Login failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not log in. Please try again." });
  }
};

const logout = async (req, res) => {
  const refreshToken = req.cookies?.letsrento_refresh;
  if (refreshToken && req.cookies?.letsrento_csrf && !hasValidCsrfToken(req)) {
    return res.status(403).json({ success: false, message: "The sign-out request could not be verified." });
  }
  if (refreshToken && process.env.JWT_REFRESH_SECRET) {
    try {
      const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
      if (payload.type === "refresh") {
        const user = await User.findById(payload.userId);
        if (user) {
          if (payload.jti) {
            await RefreshSession.deleteOne({ userId: user._id, sessionId: payload.jti });
          } else if (user.refreshTokenHash && await bcrypt.compare(refreshToken, user.refreshTokenHash)) {
            await User.updateOne({ _id: user._id }, { $unset: { refreshTokenHash: 1 } });
          }
        }
      }
    } catch (error) {
      if (!["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) {
        console.error("Session logout failed:", error?.name || "Error");
        clearAuthCookies(res);
        return res.status(500).json({ success: false, message: "Could not revoke this session." });
      }
    }
  }
  clearAuthCookies(res);
  return res.json({ success: true, message: "Logged out successfully." });
};

const getCurrentUser = async (req, res) => {
  try {
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    return res.json({ success: true, user: publicUser(user), redirectTo: redirectForUser(user).redirectTo });
  } catch (error) {
    console.error("Current user lookup failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load your account." });
  }
};

const createOnboardingPhoneVerificationSession = async (req, res) => {
  const hasBearer = req.headers.authorization?.startsWith("Bearer ");
  const token = hasBearer
    ? req.headers.authorization.slice(7)
    : req.cookies?.letsrento_session;
  if (!token || !process.env.JWT_SECRET) {
    return res.status(401).json({ success: false, message: "Sign in to verify your mobile number." });
  }
  if (!hasBearer && !hasValidCsrfToken(req)) {
    return res.status(403).json({ success: false, message: "The request could not be verified." });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
  }
  if (!payload.userId || payload.type) {
    return res.status(401).json({ success: false, message: "A valid sign-in session is required." });
  }

  try {
    const user = await User.findById(payload.userId);
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
    }
    if (user.role === "admin") {
      return res.status(403).json({ success: false, message: "Admin accounts cannot use mobile onboarding." });
    }
    if (user.isPhoneVerified === true) {
      return res.status(409).json({ success: false, message: "This account's mobile number is already verified." });
    }
    return res.json({
      success: true,
      verificationToken: createPhoneVerificationToken(user),
    });
  } catch (error) {
    console.error("Onboarding phone session failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not start mobile verification." });
  }
};

const logoutAllSessions = async (req, res) => {
  if (!hasValidCsrfToken(req)) {
    return res.status(403).json({ success: false, message: "The sign-out request could not be verified." });
  }
  try {
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    user.sessionVersion = Number(user.sessionVersion || 0) + 1;
    await user.save();
    await RefreshSession.deleteMany({ userId: user._id });
    clearAuthCookies(res);
    return res.json({ success: true, message: "All sessions have been signed out." });
  } catch (error) {
    console.error("Sign out all sessions failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not sign out other sessions." });
  }
};

const selectRole = async (req, res) => {
  try {
    const requestedRole = req.body.role;
    if (!["tenant", "owner", "buyer", "seller"].includes(requestedRole)) {
      return res.status(400).json({ success: false, message: "Choose Tenant or Owner." });
    }
    const role = requestedRole === "buyer" ? "tenant" : requestedRole === "seller" ? "owner" : requestedRole;
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (user.role === "admin") return res.status(403).json({ success: false, message: "Admin accounts cannot change roles." });
    if (!publicUser(user).profileComplete) {
      return res.status(403).json({ success: false, message: "Complete your profile before choosing an account type." });
    }
    user.role = role;
    user.activeRole = role;
    user.roles = [...new Set([...(user.roles || []), role])];
    await user.save();
    return res.json({ success: true, message: "Your account is ready.", user: publicUser(user) });
  } catch (error) {
    console.error("Role selection failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not save your account type." });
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

    const email = payload.email.trim().toLowerCase();
    let user = await User.findOne({ googleId: payload.sub });
    if (!user) {
      if (await User.exists({ email })) {
        return res.status(409).json({
          success: false,
          message: "An account already uses this email. Sign in with that account; accounts are not merged automatically.",
        });
      }
      const pendingEmail = await PendingRegistration.findOne({ email }).select("_id registrationType");
      if (pendingEmail && pendingEmail.registrationType !== "google") {
        return res.status(409).json({
          success: false,
          message: "A registration is already in progress for this email. Finish it or use the existing sign-in method.",
        });
      }
      const fullName = String(payload.name || "").trim().split(/\s+/);
      const registrationChallengeToken = whatsappAuthService.createChallengeToken();
      const now = new Date();
      const pending = await PendingRegistration.findOneAndUpdate(
        { email, registrationType: "google" },
        {
          $set: {
            email,
            registrationType: "google",
            firstName: String(payload.given_name || fullName[0] || "").trim(),
            lastName: String(payload.family_name || fullName.slice(1).join(" ") || "").trim(),
            googleId: payload.sub,
            profilePicture: String(payload.picture || ""),
            challengeTokenHash: whatsappAuthService.hashToken(registrationChallengeToken),
            expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
          },
          $unset: {
            phone: "",
            phoneVerifiedAt: "",
            registrationTokenHash: "",
            registrationTokenExpiresAt: "",
            consumedAt: "",
          },
        },
        { returnDocument: "after", upsert: true, runValidators: true, setDefaultsOnInsert: true }
      );
      await WhatsAppOtpChallenge.deleteMany({ pendingRegistrationId: pending._id });
      return res.json({
        success: true,
        registrationRequired: true,
        registrationChallengeToken,
        googleUser: {
          firstName: pending.firstName || "",
          lastName: pending.lastName || "",
          email: pending.email,
          profilePicture: pending.profilePicture || "",
        },
        message: "Add and verify a mobile number to finish creating your Google account.",
      });
    } else {
      if (!user.authenticationProviders?.includes("google")) {
        user.authenticationProviders = [...(user.authenticationProviders || []), "google"];
      }
      if (user.isVerified !== true) user.isVerified = true;
      await user.save();
    }

    if (requiresPhoneVerification(user)) {
      clearAuthCookies(res);
      return phoneVerificationResponse(user, res);
    }
    const tokens = await issueSession(user, res);
    const { needsProfile, redirectTo } = redirectForUser(user);
    return res.json({
      success: true,
      message: "Signed in with Google.",
      token: tokens.accessToken,
      user: publicUser(user),
      needsProfile,
      redirectTo,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: "An account with these details already exists. Sign in with that account." });
    }
    console.error("Google sign-in failed:", error?.name || "Error");
    return res.status(401).json({ success: false, message: "Google sign-in failed. Please try again." });
  }
};

const switchAccount = async (req, res) => {
  try {
    const role = req.body.role;
    if (!["tenant", "owner"].includes(role)) return res.status(400).json({ success: false, message: "Choose Tenant or Owner." });
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (user.role === "admin") return res.status(403).json({ success: false, message: "Admin accounts cannot switch roles." });
    user.activeRole = role;
    user.role = role;
    user.roles = [...new Set([...(user.roles || []), role])];
    await user.save();
    return res.json({
      success: true,
      user: publicUser(user),
      redirectTo: role === "owner" ? "/seller" : "/buyer",
    });
  } catch (error) {
    console.error("Account mode switch failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not switch account mode." });
  }
};

const refreshSession = async (req, res) => {
  let refreshUser;
  try {
    if (!process.env.JWT_REFRESH_SECRET) {
      return res.status(503).json({ success: false, message: "Session refresh is not configured." });
    }
    const refreshToken = req.cookies?.letsrento_refresh;
    if (!refreshToken) return res.status(401).json({ success: false, message: "Refresh session is missing." });
    if (!hasValidCsrfToken(req)) {
      return res.status(403).json({ success: false, message: "The session refresh request could not be verified." });
    }
    const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    if (payload.type !== "refresh") return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    const user = await User.findById(payload.userId);
    refreshUser = user;
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "This session was revoked. Please log in again." });
    }
    if (requiresPhoneVerification(user)) {
      return phoneVerificationResponse(user, res);
    }
    let expectedTokenHash;
    if (payload.jti) {
      const session = await RefreshSession.findOne({
        userId: user._id,
        sessionId: payload.jti,
        expiresAt: { $gt: new Date() },
      });
      if (!session) {
        return res.status(401).json({ success: false, message: "Refresh session is invalid." });
      }
      if (!(await bcrypt.compare(refreshToken, session.tokenHash))) {
        user.sessionVersion = Number(user.sessionVersion || 0) + 1;
        await user.save();
        await RefreshSession.deleteMany({ userId: user._id });
        clearAuthCookies(res);
        return res.status(401).json({ success: false, message: "Refresh token reuse was detected. Please sign in again." });
      }
      expectedTokenHash = session.tokenHash;
    } else if (!user.refreshTokenHash || !(await bcrypt.compare(refreshToken, user.refreshTokenHash))) {
      return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    }
    const tokens = await issueSession(
      user,
      res,
      payload.jti,
      expectedTokenHash,
      payload.authTime || (payload.iat ? payload.iat * 1000 : undefined)
    );
    return res.json({ success: true, token: tokens.accessToken, user: publicUser(user) });
  } catch (error) {
    if (error?.name === "RefreshRotationError") {
      if (refreshUser) {
        try {
          refreshUser.sessionVersion = Number(refreshUser.sessionVersion || 0) + 1;
          await refreshUser.save();
          await RefreshSession.deleteMany({ userId: refreshUser._id });
        } catch (revokeError) {
          console.error("Refresh token reuse revocation failed:", revokeError?.name || "Error");
          clearAuthCookies(res);
          return res.status(500).json({ success: false, message: "Could not revoke the refresh session." });
        }
      }
      clearAuthCookies(res);
      return res.status(401).json({ success: false, message: "Refresh token reuse was detected. Please sign in again." });
    }
    if (["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name)) {
      return res.status(401).json({ success: false, message: "Refresh session is invalid or expired." });
    }
    console.error("Session refresh failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not refresh the session." });
  }
};

const updateProfile = async (req, res) => {
  try {
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    const firstName = String(req.body.firstName || "").trim();
    const lastName = String(req.body.lastName || "").trim();
    const requestedEmail = String(req.body.email || "").trim().toLowerCase();
    const city = String(req.body.city || "").trim();
    const gender = String(req.body.gender || "");
    if (!firstName || !lastName || !city) return res.status(400).json({ success: false, message: "Name and city are required." });
    if (requestedEmail && requestedEmail !== user.email) {
      return res.status(400).json({ success: false, message: "Email changes require verification. Contact support to update your account email." });
    }

    const username = String(req.body.username ?? user.username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
      return res.status(400).json({ success: false, message: "Username must be 3–30 characters and use letters, numbers, dots, underscores, or hyphens." });
    }
    const currentPhone = normalizeIndianPhone(user.phone || user.mobile);
    if (req.body.phone !== undefined && normalizeIndianPhone(req.body.phone) !== currentPhone) {
      return res.status(400).json({ success: false, message: "Mobile number changes require verification in account security settings." });
    }
    if (username !== user.username) {
      const duplicate = await User.findOne({
        _id: { $ne: user._id },
        username,
      }).select("username");
      if (duplicate) {
        return res.status(409).json({ success: false, message: "This username is already registered." });
      }
    }

    user.firstName = firstName;
    user.lastName = lastName;
    user.username = username;
    user.gender = ["Male", "Female", "Non-binary", "Prefer not to say"].includes(gender) ? gender : "";
    user.city = city;
    user.profileComplete = true;
    await user.save();
    const account = publicUser(user);
    return res.json({
      success: true,
      message: account.accountVerified ? "Your profile and mobile number are verified." : "Profile saved. Verify your mobile number to secure your account.",
      user: account,
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "That profile value is already in use." });
    console.error("Profile update failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not save profile." });
  }
};

const updateProfilePicture = async (req, res) => {
  if (!req.file?.path) return res.status(400).json({ success: false, message: "Choose an image to upload." });
  try {
    const user = await User.findByIdAndUpdate(
      req.auth.userId,
      { $set: { profilePicture: req.file.path } },
      { returnDocument: "after", runValidators: true }
    );
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    return res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error("Profile picture update failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not update your profile picture." });
  }
};

const changePassword = async (req, res) => {
  const body = req.body || {};
  const currentPassword = String(body.currentPassword || "");
  const password = String(body.password || body.newPassword || "");
  const confirmPassword = String(body.confirmPassword || body.confirmNewPassword || "");
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ success: false, message: "Password must be between 8 and 128 characters." });
  }
  if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Passwords do not match." });

  try {
    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    if (user.password) {
      if (!currentPassword || !(await bcrypt.compare(currentPassword, user.password))) {
        return res.status(401).json({ success: false, message: "Current password is incorrect." });
      }
    } else if (user.googleId && user.authenticationProviders?.includes("google")) {
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const credential = String(body.googleCredential || "");
      if (!clientId || !credential) {
        return res.status(401).json({ success: false, message: "Reauthenticate with Google before creating a password." });
      }
      try {
        const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: credential, audience: clientId });
        if (ticket.getPayload()?.sub !== user.googleId) {
          return res.status(401).json({ success: false, message: "Google reauthentication did not match this account." });
        }
      } catch {
        return res.status(401).json({ success: false, message: "Google reauthentication failed." });
      }
    } else {
      return res.status(403).json({ success: false, message: "This account cannot set a password." });
    }

    user.password = await bcrypt.hash(password, 12);
    user.authenticationProviders = [...new Set([...(user.authenticationProviders || []), "password"])];
    user.sessionVersion = Number(user.sessionVersion || 0) + 1;
    user.refreshTokenHash = undefined;
    await user.save();
    await RefreshSession.deleteMany({ userId: user._id });
    const tokens = await issueSession(user, res);
    return res.json({
      success: true,
      message: "Password updated. Other sessions have been signed out.",
      token: tokens.accessToken,
      user: publicUser(user),
    });
  } catch (error) {
    console.error("Password change failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not update your password." });
  }
};

module.exports = {
  login,
  logout,
  getCurrentUser,
  selectRole,
  googleSignIn,
  switchAccount,
  refreshSession,
  createOnboardingPhoneVerificationSession,
  updateProfile,
  updateProfilePicture,
  changePassword,
  logoutAllSessions,
  publicUser,
  sessionCookieOptions,
  issueSession,
};
