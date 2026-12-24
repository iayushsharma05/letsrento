const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const {
  APPLICATION_DATABASE_NAME,
  TEST_DATABASE_NAME,
  getDatabaseConfig,
} = require("../config/database");

test("production connections explicitly select letsrento even when the URI says test", () => {
  const config = getDatabaseConfig({
    NODE_ENV: "production",
    MONGO_URI: "mongodb+srv://user:password@cluster.example/test?retryWrites=true",
  });

  assert.equal(config.dbName, "letsrento");
  assert.match(config.uri, /\/test\?/);
});

test("test connections use a separate database and optional test URI", () => {
  const config = getDatabaseConfig({
    NODE_ENV: "test",
    MONGO_URI: "mongodb://localhost:27017/test",
    MONGO_TEST_URI: "mongodb://localhost:27018/test",
  });

  assert.equal(config.uri, "mongodb://localhost:27018/test");
  assert.equal(config.dbName, TEST_DATABASE_NAME);
  assert.notEqual(config.dbName, APPLICATION_DATABASE_NAME);
});

test("legacy Mongo URI works as a fallback and conflicting URIs fail explicitly", () => {
  assert.deepEqual(
    getDatabaseConfig({ NODE_ENV: "development", MONGODB_URI: "mongodb://localhost:27017/legacy" }),
    { uri: "mongodb://localhost:27017/legacy", dbName: "letsrento" }
  );
  assert.throws(
    () => getDatabaseConfig({
      MONGO_URI: "mongodb://localhost:27017/letsrento",
      MONGODB_URI: "mongodb://localhost:27017/test",
    }),
    /both set to different values/
  );
  assert.throws(() => getDatabaseConfig({}), /URI is not configured/);
});

test("all application models use Mongoose's centralized default connection", () => {
  const modelFiles = [
    "../models/User",
    "../models/Property",
    "../models/WhatsAppOtpChallenge",
    "../models/PendingRegistration",
    "../models/RefreshSession",
    "../models/Notification",
    "../models/Message",
    "../models/Donation",
    "../models/PushSubscription",
    "../models/Deal",
    "../models/PasswordResetChallenge",
    "../models/EmailOtpRateLimit",
  ];
  const models = modelFiles.map((file) => require(file));

  for (const model of models) {
    assert.equal(model.db, mongoose.connection, `${model.modelName} must use the default connection`);
  }
});
