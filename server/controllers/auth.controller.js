const bcrypt = require("bcryptjs");
const { randomUUID } = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const { validateContact, contactFilters } = require("../validations/profile");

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
    phone,
    profilePicture: user.profilePicture || "",
    createdAt: user.createdAt,
    gender: user.gender || "",
    city: user.city || "",
    profileComplete,
    accountVerified: profileComplete && Boolean(user.email && user.isVerified),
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
const refreshSessionLifetimeMs = 90 * 24 * 60 * 60 * 1000;

const clearAuthCookies = (res) => {
  res.clearCookie("letsrento_session", sessionCookieOptions);
  res.clearCookie("letsrento_refresh", sessionCookieOptions);
};

const issueSession = async (user, res, existingSessionId) => {
  if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET) {
    throw new Error("Token secrets are not configured.");
  }
  const sessionVersion = Number(user.sessionVersion || 0);
  const sessionId = existingSessionId || randomUUID();
  const refreshExpiresAt = new Date(Date.now() + refreshSessionLifetimeMs);
  const accessToken = jwt.sign(
    { userId: user._id.toString(), role: user.activeRole || user.role, sessionVersion },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  const refreshToken = jwt.sign(
    { userId: user._id.toString(), type: "refresh", sessionVersion, jti: sessionId },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "90d" }
  );
  await RefreshSession.findOneAndUpdate(
    { userId: user._id, sessionId },
    { $set: { tokenHash: await bcrypt.hash(refreshToken, 12), expiresAt: refreshExpiresAt } },
    { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
  );
  if (user.refreshTokenHash) {
    await User.updateOne({ _id: user._id }, { $unset: { refreshTokenHash: 1 } });
    user.refreshTokenHash = undefined;
  }
  res.cookie("letsrento_session", accessToken, { ...sessionCookieOptions, maxAge: 15 * 60 * 1000 });
  res.cookie("letsrento_refresh", refreshToken, { ...sessionCookieOptions, maxAge: refreshSessionLifetimeMs });
  return { accessToken, refreshToken };
};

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
      const fullName = String(payload.name || "").trim().split(/\s+/);
      user = new User({
        firstName: String(payload.given_name || fullName[0] || "").trim(),
        lastName: String(payload.family_name || fullName.slice(1).join(" ") || "").trim(),
        email,
        googleId: payload.sub,
        authenticationProviders: ["google"],
        isVerified: true,
      });
      await user.save();
    } else {
      if (!user.authenticationProviders?.includes("google")) {
        user.authenticationProviders = [...(user.authenticationProviders || []), "google"];
      }
      if (user.isVerified !== true) user.isVerified = true;
      await user.save();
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
  try {
    if (!process.env.JWT_REFRESH_SECRET) {
      return res.status(503).json({ success: false, message: "Session refresh is not configured." });
    }
    const refreshToken = req.cookies?.letsrento_refresh;
    if (!refreshToken) return res.status(401).json({ success: false, message: "Refresh session is missing." });
    const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    if (payload.type !== "refresh") return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    const user = await User.findById(payload.userId);
    if (!user || Number(payload.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "This session was revoked. Please log in again." });
    }
    if (payload.jti) {
      const session = await RefreshSession.findOne({
        userId: user._id,
        sessionId: payload.jti,
        expiresAt: { $gt: new Date() },
      });
      if (!session || !(await bcrypt.compare(refreshToken, session.tokenHash))) {
        return res.status(401).json({ success: false, message: "Refresh session is invalid." });
      }
    } else if (!user.refreshTokenHash || !(await bcrypt.compare(refreshToken, user.refreshTokenHash))) {
      return res.status(401).json({ success: false, message: "Refresh session is invalid." });
    }
    const tokens = await issueSession(user, res, payload.jti);
    return res.json({ success: true, token: tokens.accessToken, user: publicUser(user) });
  } catch (error) {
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

    const contact = validateContact({
      username: req.body.username ?? user.username,
      phone: req.body.phone ?? user.phone ?? user.mobile,
    });
    if (contact.error) return res.status(400).json({ success: false, message: contact.error });
    if (contact.username !== user.username || contact.phone !== user.phone) {
      const duplicate = await User.findOne({
        _id: { $ne: user._id },
        $or: contactFilters(contact),
      }).select("username");
      if (duplicate) {
        const field = duplicate.username === contact.username ? "username" : "phone number";
        return res.status(409).json({ success: false, message: `This ${field} is already registered.` });
      }
    }

    user.firstName = firstName;
    user.lastName = lastName;
    user.username = contact.username;
    user.phone = contact.phone;
    user.mobile = contact.phone;
    user.gender = ["Male", "Female", "Non-binary", "Prefer not to say"].includes(gender) ? gender : "";
    user.city = city;
    user.profileComplete = true;
    await user.save();
    const account = publicUser(user);
    return res.json({
      success: true,
      message: account.accountVerified ? "Your account is verified." : "Profile saved. Email confirmation is still required.",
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

module.exports = {
  login,
  logout,
  getCurrentUser,
  selectRole,
  googleSignIn,
  switchAccount,
  refreshSession,
  updateProfile,
  updateProfilePicture,
  publicUser,
  sessionCookieOptions,
  issueSession,
};
