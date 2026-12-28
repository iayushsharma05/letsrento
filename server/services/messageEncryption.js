const { createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require("node:crypto");

const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = "v1.";

function configuredMasterKey() {
  const configured = process.env.MESSAGE_ENCRYPTION_KEY || "";
  if (/^[0-9a-f]{64}$/i.test(configured)) return Buffer.from(configured, "hex");

  const decoded = Buffer.from(configured, "base64");
  return decoded.length === 32 && decoded.toString("base64") === configured ? decoded : null;
}

function messageEncryptionConfigured() {
  return configuredMasterKey() !== null;
}

function messageKey(id) {
  const master = configuredMasterKey();
  if (!master) throw new Error("MESSAGE_ENCRYPTION_KEY must encode exactly 32 bytes.");
  return hkdfSync("sha256", master, String(id), "letsrento/chat/v1", 32);
}

// Bind each body to its listing and participants. Receipts can change independently.
function context({ property, sender, recipient }) {
  return Buffer.from([property, sender, recipient].join(":").toLowerCase());
}

function encryptMessage(message, text) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", messageKey(message._id), iv);
  cipher.setAAD(context(message));
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

function encryptMessageImage(message, image) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", messageKey(message._id), iv);
  cipher.setAAD(Buffer.concat([context(message), Buffer.from(":image")]));
  const body = Buffer.concat([cipher.update(image), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function readMessageImage(message, encryptedImage) {
  if (!Buffer.isBuffer(encryptedImage) || encryptedImage.length <= IV_BYTES + TAG_BYTES) {
    throw new Error("Invalid encrypted chat image.");
  }
  const decipher = createDecipheriv("aes-256-gcm", messageKey(message._id), encryptedImage.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.concat([context(message), Buffer.from(":image")]));
  decipher.setAuthTag(encryptedImage.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(encryptedImage.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

function readMessageText(message) {
  const { encryptedText, text } = message;
  // Pre-encryption rows have only a text field. Never fall back after a failed verification.
  if (encryptedText === undefined && typeof text === "string") return text;
  if (typeof encryptedText !== "string" || !encryptedText.startsWith(PREFIX)) {
    throw new Error("Unknown chat message format.");
  }
  const data = Buffer.from(encryptedText.slice(PREFIX.length), "base64url");
  if (data.length < IV_BYTES + TAG_BYTES || PREFIX + data.toString("base64url") !== encryptedText) {
    throw new Error("Invalid encrypted chat message.");
  }
  const decipher = createDecipheriv("aes-256-gcm", messageKey(message._id), data.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(context(message));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}

module.exports = {
  messageEncryptionConfigured,
  encryptMessage,
  readMessageText,
  encryptMessageImage,
  readMessageImage,
};
