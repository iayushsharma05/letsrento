const User = require("../models/User");
const PendingRegistration = require("../models/PendingRegistration");

const completePendingRegistration = async (pendingId, session) => {
  const pending = await PendingRegistration.findOneAndUpdate(
    {
      _id: pendingId,
      emailVerifiedAt: { $type: "date" },
      phoneVerifiedAt: { $type: "date" },
      consumedAt: { $exists: false },
    },
    { $set: { consumedAt: new Date() } },
    { returnDocument: "after", session }
  );
  if (!pending) return null;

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
    password: pending.passwordHash,
    authenticationProviders: ["password", "whatsapp"],
    isVerified: true,
    role: null,
  });
  await user.save({ session });
  await PendingRegistration.deleteOne({ _id: pending._id }, { session });
  return user;
};

module.exports = { completePendingRegistration };
