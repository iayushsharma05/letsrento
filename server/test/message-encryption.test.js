const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { Types } = require("mongoose");
const Message = require("../models/Message");
const {
  messageEncryptionConfigured,
  encryptMessage,
  readMessageText,
  encryptMessageImage,
  readMessageImage,
} = require("../services/messageEncryption");
const { encryptHistory } = require("../scripts/encryptMessages");

const key = () => randomBytes(32).toString("hex");
process.env.MESSAGE_ENCRYPTION_KEY = key();
const id = () => new Types.ObjectId();
const fields = { _id: id(), property: id(), sender: id(), recipient: id() };

test("message encryption round-trips Unicode and uses fresh randomness", async () => {
  const text = "नमस्ते 🏠\nಮನೆ".padEnd(1000, "₹");
  const encryptedText = encryptMessage(fields, text);
  assert.notEqual(encryptedText, encryptMessage(fields, text));
  const message = new Message({ ...fields, encryptedText, text });
  await message.validate();
  assert.equal(message.toObject().text, undefined);
  assert.equal(readMessageText({ ...message.toObject(), seenAt: new Date() }), text);
  await assert.rejects(new Message({ ...fields, text }).validate(), /encryptedText/);
});

test("Render's generated base64 256-bit key enables message encryption", (t) => {
  const originalKey = process.env.MESSAGE_ENCRYPTION_KEY;
  t.after(() => { process.env.MESSAGE_ENCRYPTION_KEY = originalKey; });
  process.env.MESSAGE_ENCRYPTION_KEY = randomBytes(32).toString("base64");

  assert.equal(messageEncryptionConfigured(), true);
  const encryptedText = encryptMessage(fields, "Render key works");
  assert.equal(readMessageText({ ...fields, encryptedText }), "Render key works");
});

test("changed contents, the wrong participants or key cannot reveal a message", (t) => {
  const originalKey = process.env.MESSAGE_ENCRYPTION_KEY;
  t.after(() => { process.env.MESSAGE_ENCRYPTION_KEY = originalKey; });
  const message = { ...fields, encryptedText: encryptMessage(fields, "Hello") };
  for (const name of Object.keys(fields)) {
    assert.throws(() => readMessageText({ ...message, [name]: id() }));
  }
  const bytes = Buffer.from(message.encryptedText.slice(3), "base64url");
  bytes[bytes.length - 1] ^= 1;
  for (const encryptedText of ["v2.invalid", "", "v1." + bytes.toString("base64url")]) {
    assert.throws(() => readMessageText({ ...fields, encryptedText, text: "Untrusted substitute" }));
  }
  process.env.MESSAGE_ENCRYPTION_KEY = key();
  assert.throws(() => readMessageText(message));
});

test("chat image encryption binds image bytes to the message and participants", () => {
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  const encrypted = encryptMessageImage(fields, image);
  assert.notDeepEqual(encrypted, image);
  assert.deepEqual(readMessageImage(fields, encrypted), image);
  for (const name of Object.keys(fields)) {
    assert.throws(() => readMessageImage({ ...fields, [name]: id() }, encrypted));
  }
  const changed = Buffer.from(encrypted);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => readMessageImage(fields, changed));
});

test("Cloudinary-backed chat attachments validate without storing image bytes in MongoDB", async () => {
  const message = new Message({
    ...fields,
    encryptedText: encryptMessage(fields, ""),
    kind: "image",
    attachments: [{
      cloudinaryPublicId: "letsrento/chat/example.bin",
      mimeType: "image/png",
      size: 10,
    }],
  });

  await message.validate();
  assert.equal(message.attachments[0].encryptedData, undefined);
});

test("empty image-only message text still round-trips through authenticated encryption", () => {
  const encryptedText = encryptMessage(fields, "");
  assert.equal(readMessageText({ ...fields, encryptedText }), "");
});

test("history migration previews, encrypts once, preserves receipts and checks the old key", async (t) => {
  const originalKey = process.env.MESSAGE_ENCRYPTION_KEY;
  t.after(() => { process.env.MESSAGE_ENCRYPTION_KEY = originalKey; });
  const seenAt = new Date();
  const row = { ...fields, seenAt, text: "Earlier message" };
  const rows = (filter) => filter.encryptedText.$exists === Boolean(row.encryptedText) ? [row] : [];
  const collection = {
    find: rows,
    countDocuments: (filter) => rows(filter).length,
    updateOne(filter, update) {
      assert.equal(filter._id, row._id);
      assert.equal(filter.encryptedText.$exists, false);
      Object.assign(row, update.$set);
      for (const name of Object.keys(update.$unset)) delete row[name];
      return { modifiedCount: 1 };
    },
  };
  assert.equal(await encryptHistory(collection), 1);
  assert.equal(row.text, "Earlier message");
  assert.equal(await encryptHistory(collection, true), 1);
  assert.equal(row.text, undefined);
  assert.equal(row.seenAt, seenAt);
  assert.equal(readMessageText(row), "Earlier message");
  assert.equal(await encryptHistory(collection, true), 0);
  process.env.MESSAGE_ENCRYPTION_KEY = key();
  await assert.rejects(encryptHistory(collection, true));
});
