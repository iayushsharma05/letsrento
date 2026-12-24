const mongoose = require("mongoose");
const Message = require("../models/Message");
const { getDatabaseConfig } = require("../config/database");
const { encryptMessage, readMessageText, messageEncryptionConfigured } = require("../services/messageEncryption");

async function encryptHistory(collection, apply = false) {
  if (!messageEncryptionConfigured()) throw new Error("Invalid message key.");
  // Stop before modifying history if this database already uses a different key.
  for await (const row of collection.find({ encryptedText: { $exists: true } })) {
    readMessageText(row);
  }
  const legacy = { text: { $type: "string" }, encryptedText: { $exists: false } };
  if (!apply) return collection.countDocuments(legacy);

  let changed = 0;
  for await (const row of collection.find(legacy)) {
    const { _id, property, sender, recipient, text } = row;
    const encryptedText = encryptMessage(row, text);
    if (readMessageText({ _id, property, sender, recipient, encryptedText }) !== text) {
      throw new Error("Message verification failed.");
    }
    // Keep the original timestamps and any concurrently recorded delivery or read receipts.
    const result = await collection.updateOne(
      { _id, property, sender, recipient, text, encryptedText: { $exists: false } },
      { $set: { encryptedText }, $unset: { text: "" } }
    );
    changed += result.modifiedCount;
  }
  return changed;
}

async function main() {
  require("dotenv").config({ path: `${__dirname}/../.env`, quiet: true });
  const apply = process.argv.includes("--apply");
  if (!messageEncryptionConfigured()) {
    console.error("Set MONGO_URI and a valid MESSAGE_ENCRYPTION_KEY first.");
    process.exitCode = 1;
    return;
  }
  const { uri, dbName } = getDatabaseConfig();
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  console.log(`Connected database: ${mongoose.connection.db.databaseName}`);
  const count = await encryptHistory(Message.collection, apply);
  console.log(apply ? `Encrypted ${count} messages.` : `Dry run found ${count} messages to encrypt. No changes made.`);
}

if (require.main === module) {
  main().catch(() => {
    console.error("Migration stopped. Check the database connection, key and message format before retrying.");
    process.exitCode = 1;
  }).finally(() => mongoose.disconnect());
}

module.exports = { encryptHistory };
