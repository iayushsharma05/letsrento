const APPLICATION_DATABASE_NAME = "letsrento";
const TEST_DATABASE_NAME = "letsrento_test";

const getDatabaseConfig = (env = process.env) => {
  const mongoUri = String(env.MONGO_URI || "").trim();
  const legacyMongoUri = String(env.MONGODB_URI || "").trim();
  const testMongoUri = String(env.MONGO_TEST_URI || "").trim();

  if (mongoUri && legacyMongoUri && mongoUri !== legacyMongoUri) {
    throw new Error("MONGO_URI and MONGODB_URI are both set to different values. Keep only MONGO_URI.");
  }

  const uri = env.NODE_ENV === "test"
    ? testMongoUri || mongoUri || legacyMongoUri
    : mongoUri || legacyMongoUri;
  if (!uri) throw new Error("MongoDB connection URI is not configured.");

  return {
    uri,
    dbName: env.NODE_ENV === "test" ? TEST_DATABASE_NAME : APPLICATION_DATABASE_NAME,
  };
};

module.exports = {
  APPLICATION_DATABASE_NAME,
  TEST_DATABASE_NAME,
  getDatabaseConfig,
};
