const mongoose = require("mongoose");
const User = require("../models/User");
const PendingRegistration = require("../models/PendingRegistration");
const PasswordResetChallenge = require("../models/PasswordResetChallenge");
const EmailOtpRateLimit = require("../models/EmailOtpRateLimit");

let connectionPromise;

const initializeAuthIndexes = async () => {
  let indexes = [];
  try {
    indexes = await User.collection.indexes();
  } catch (error) {
    if (error.code !== 26) throw error;
  }

  const legacyPhoneIndex = indexes.find((index) => index.name === "phone_1" && index.unique && !index.sparse);
  if (legacyPhoneIndex) await User.collection.dropIndex("phone_1");
  if (indexes.some((index) => index.name === "authgearId_1")) {
    await User.collection.dropIndex("authgearId_1");
  }

  await Promise.all([
    User.createIndexes(),
    PendingRegistration.init(),
    PasswordResetChallenge.init(),
    EmailOtpRateLimit.init(),
  ]);
};

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MongoDB connection URI is not configured.");
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(mongoUri)
      .then(async () => {
        await initializeAuthIndexes();
        console.log("✅ MongoDB Connected Successfully");
        return mongoose.connection;
      })
      .finally(() => {
        connectionPromise = undefined;
      });
  }

  return connectionPromise;
};

module.exports = connectDB;