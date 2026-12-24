const mongoose = require("mongoose");
const User = require("../models/User");
const PendingRegistration = require("../models/PendingRegistration");
const PasswordResetChallenge = require("../models/PasswordResetChallenge");
const EmailOtpRateLimit = require("../models/EmailOtpRateLimit");
const WhatsAppOtpChallenge = require("../models/WhatsAppOtpChallenge");
const { getDatabaseConfig } = require("./database");

let connectionPromise;

const initializeAuthIndexes = async () => {
  let indexes = [];
  try {
    indexes = await User.collection.indexes();
  } catch (error) {
    if (error.code !== 26) throw error;
  }

  for (const name of ["phone_1", "mobile_1", "verified_whatsapp_phone_unique"]) {
    if (indexes.some((index) => index.name === name)) await User.collection.dropIndex(name);
  }
  if (indexes.some((index) => index.name === "authgearId_1")) {
    await User.collection.dropIndex("authgearId_1");
  }

  await Promise.all([
    User.createIndexes(),
    PendingRegistration.init(),
    PasswordResetChallenge.init(),
    EmailOtpRateLimit.init(),
    WhatsAppOtpChallenge.init(),
  ]);
};

const connectDB = async () => {
  const { uri, dbName } = getDatabaseConfig();
  if (mongoose.connection.readyState === 1) {
    if (mongoose.connection.name !== dbName) {
      throw new Error(`MongoDB is already connected to "${mongoose.connection.name}", expected "${dbName}".`);
    }
    return mongoose.connection;
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(uri, { dbName })
      .then(async () => {
        const connectedDatabase = mongoose.connection.db.databaseName;
        if (connectedDatabase !== dbName || User.db.name !== dbName) {
          throw new Error(`MongoDB connected to an unexpected database. Expected "${dbName}".`);
        }
        await initializeAuthIndexes();
        console.log("MongoDB connected successfully");
        console.log(`Connected database: ${connectedDatabase}`);
        console.log(`User model database: ${User.db.name}`);
        return mongoose.connection;
      })
      .finally(() => {
        connectionPromise = undefined;
      });
  }

  return connectionPromise;
};

module.exports = connectDB;