const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const mongoose = require("mongoose");
process.env.MESSAGE_ENCRYPTION_KEY = require("node:crypto").randomBytes(32).toString("hex");
process.env.VAPID_PUBLIC_KEY = "mock-public";
process.env.VAPID_PRIVATE_KEY = "mock-private";
const webPush = require("../services/pushTransport");
const jwt = require("jsonwebtoken");
const authenticate = require("../middleware/auth.middleware");
const Property = require("../models/Property");
const User = require("../models/User");
const Message = require("../models/Message");
const Notification = require("../models/Notification");
const PushSubscription = require("../models/PushSubscription");
const { listProperties, getProperty } = require("../controllers/property.controller");
const { sendMessage, getMessageImage, conversation, conversations, readConversation, acknowledgeDelivery } = require("../controllers/message.controller");
const { listMyOrders } = require("../controllers/deal.controller");
const Deal = require("../models/Deal");
const { streamUpdates, publishUpdate } = require("../services/live.service");
const { sendPushNotification } = require("../services/push.service");
const { encryptMessage } = require("../services/messageEncryption");
const chatImageStorage = require("../services/chatImageStorage");

const me = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const home = new mongoose.Types.ObjectId();
const request = () => ({
  auth: { userId: String(me), activeRole: "tenant", exp: Math.floor(Date.now() / 1000) + 120 },
  params: { propertyId: String(home) }, query: {}, body: { participant: String(other) },
});
const response = () => Object.assign(new EventEmitter(), {
  code: 200, set() {}, lines: [], write(line) { this.lines.push(line); },
  status(code) { this.code = code; return this; },
  json(data) { this.body = data; }, send(data) { this.sent = data; },
});
const query = (data) => ({
  select() { return this; }, populate() { return this; }, sort() { return this; },
  lean: async () => data, then: (resolve) => resolve(data),
});

test("a switched tenant's current role overrides the old token before search and pagination", async (t) => {
  process.env.JWT_SECRET = "local-test-only";
  const req = request();
  req.headers = { authorization: "Bearer " + jwt.sign({ userId: String(me), role: "owner" }, process.env.JWT_SECRET) };
  t.mock.method(User, "findById", () => query({ activeRole: "tenant" }));
  await authenticate(req, response(), () => {});
  assert.equal(req.auth.activeRole, "tenant");
  const find = t.mock.method(Property, "find", () => query([]));
  await listProperties(req, response());
  assert.deepEqual(find.mock.calls[0].arguments[0].owner, { $ne: String(me) });
  await listProperties({ query: {} }, response());
  assert.equal(find.mock.calls[1].arguments[0].owner, undefined);
  req.auth.activeRole = "owner";
  await listProperties(req, response());
  assert.equal(find.mock.calls[2].arguments[0].owner, undefined);
});

test("tenant detail links hide owned properties and allow other owners' properties", async (t) => {
  let owner = me;
  t.mock.method(Property, "findById", () => query({ owner: { _id: owner }, toObject: () => ({ owner, pinCode: "123" }) }));
  const view = t.mock.method(Property, "updateOne", async () => {});
  const hidden = response();
  await getProperty(request(), hidden);
  assert.equal(hidden.code, 404);
  assert.equal(view.mock.callCount(), 0);
  owner = other;
  const visible = response();
  await getProperty(request(), visible);
  assert.equal(visible.body.property.owner, other);
  assert.equal(visible.body.property.pinCode, undefined);
});

test("public property detail includes the owner's profile photo", async (t) => {
  const owner = {
    _id: other,
    firstName: "Owner",
    profilePicture: "https://images.example/owner.png",
    isPhoneVerified: true,
  };
  const property = {
    _id: home,
    owner,
    toObject: () => ({ owner, title: "Rental home" }),
  };
  const populate = t.mock.method(Property, "findById", () => ({
    populate(field, selection) {
      assert.equal(field, "owner");
      assert.match(selection, /profilePicture/);
      return Promise.resolve(property);
    },
  }));
  t.mock.method(Property, "updateOne", async () => ({}));
  const res = response();

  await getProperty(request(), res);

  assert.equal(populate.mock.callCount(), 1);
  assert.equal(res.body.property.owner.profilePicture, owner.profilePicture);
});

test("dashboard filters offers and confirmed deals by current role", async (t) => {
  const req = request();
  req.query.view = "dashboard";
  t.mock.method(Property, "distinct", async () => [home]);
  const find = t.mock.method(Deal, "find", () => query([]));
  await listMyOrders(req, response());
  assert.equal(find.mock.calls[0].arguments[0].renter, String(me));
  req.auth.activeRole = "owner";
  await listMyOrders(req, response());
  assert.deepEqual(find.mock.calls[1].arguments[0], {
    property: { $in: [home] }, status: { $in: ["pending", "accepted", "confirmed", "cancelled"] },
  });
});

test("inbox maps unread counts to the right conversation and tolerates removed listings", async (t) => {
  const id = { property: home, other };
  t.mock.method(Message, "aggregate", async () => [
    { _id: id, latest: { sender: other, text: "Hello" } },
    { _id: { property: new mongoose.Types.ObjectId(), other }, latest: { sender: me } },
  ]);
  t.mock.method(Notification, "aggregate", async () => [{ _id: id, count: 3 }]);
  t.mock.method(User, "find", () => query([{ _id: other, firstName: "Test" }]));
  t.mock.method(Property, "find", () => query([{ _id: home, title: "Home", owner: other }]));
  const res = response();
  await conversations(request(), res);
  assert.equal(res.body.conversations.length, 1);
  assert.equal(res.body.conversations[0].unread, 3);
  assert.equal(res.body.conversations[0].sentByMe, false);
  assert.equal(res.body.conversations[0].lastMessage, "Hello");
  const update = t.mock.method(Notification, "updateMany", async () => ({ modifiedCount: 3 }));
  t.mock.method(Property, "findById", () => query({ owner: other }));
  t.mock.method(Message, "exists", async () => true);
  t.mock.method(Deal, "exists", async () => false);
  await readConversation(request(), response());
  assert.deepEqual(update.mock.calls[0].arguments[0], {
    recipient: String(me), actor: String(other), property: String(home), type: "message_received", readAt: { $exists: false },
  });
});

test("owners cannot read or acknowledge a conversation with an unrelated renter", async (t) => {
  const req = request();
  const outsider = new mongoose.Types.ObjectId();
  req.auth.userId = String(me);
  req.query.participant = String(outsider);
  let listing = { _id: home, owner: me };
  t.mock.method(Property, "findById", () => query(listing));
  t.mock.method(Message, "exists", async () => false);
  t.mock.method(Deal, "exists", async () => false);
  const read = t.mock.method(Message, "find", () => query([]));
  const chat = response();

  await conversation(req, chat);

  assert.equal(chat.code, 403);
  assert.equal(read.mock.callCount(), 0);

  const tampered = request();
  tampered.body.participant = String(outsider);
  listing = { _id: home, owner: other };
  const update = t.mock.method(Message, "updateMany", async () => ({ modifiedCount: 1 }));
  const receipt = response();
  await readConversation(tampered, receipt);
  assert.equal(receipt.code, 403);
  assert.equal(update.mock.callCount(), 0);
});

test("PG conversation exposes sharing options and aggregate availability for booking", async (t) => {
  const listing = {
    _id: home,
    owner: other,
    title: "Test PG",
    propertyType: "PG",
    roomTypes: [{ sharingType: "double", capacity: 2, rent: 8000 }],
    physicalRooms: [
      {
        roomNumber: "101",
        sharingType: "double",
        roomTypeId: "double",
        capacity: 2,
        bookings: [{ status: "active", bedNumber: 1, source: "ONLINE" }],
        blockedBeds: [],
      },
      { roomNumber: "102", capacity: 0, bookings: [], blockedBeds: [] },
    ],
  };
  t.mock.method(Property, "findById", () => query(listing));
  t.mock.method(Message, "find", () => query([]));
  t.mock.method(User, "findById", () => query({ _id: other, firstName: "Owner" }));

  const res = response();
  await conversation(request(), res);

  assert.equal(res.body.property.roomTypes[0].sharingType, "double");
  assert.equal(res.body.property.roomTypes[0].availableBeds, 3);
  assert.equal(res.body.property.roomTypes[0].unassignedRooms, 1);
  assert.deepEqual(res.body.property.pgAvailability, {
    totalRooms: 2,
    vacantRooms: 1,
    partiallyOccupiedRooms: 1,
    fullRooms: 0,
    availableRooms: 2,
    availableBeds: 1,
    unassignedRooms: 1,
  });
  assert.equal("physicalRooms" in res.body.property, false);
});

test("one unreadable legacy message does not prevent opening the rest of a conversation", async (t) => {
  const listing = { _id: home, owner: other, title: "Home" };
  const unreadable = {
    _id: new mongoose.Types.ObjectId(),
    property: home,
    sender: other,
    recipient: me,
    encryptedText: "invalid-ciphertext",
    createdAt: new Date().toISOString(),
    attachments: [],
  };
  const readable = {
    _id: new mongoose.Types.ObjectId(),
    property: home,
    sender: other,
    recipient: me,
    createdAt: new Date().toISOString(),
    attachments: [],
  };
  readable.encryptedText = encryptMessage(readable, "Readable message");
  t.mock.method(Property, "findById", () => query(listing));
  t.mock.method(Message, "find", () => query([unreadable, readable]));
  t.mock.method(User, "findById", () => query({ _id: other, firstName: "Owner" }));
  const errorLog = t.mock.method(console, "error", () => {});

  const res = response();
  await conversation(request(), res);

  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.messages.map((message) => message.text), ["Message unavailable", "Readable message"]);
  assert.equal(errorLog.mock.calls[0].arguments[0], "Chat messages could not be decrypted:");
  assert.equal(errorLog.mock.calls[0].arguments[1].count, 1);
});

test("only pending deliveries to the authenticated recipient can update the sender's ticks", async (t) => {
  const req = request();
  const sender = response();
  streamUpdates({ auth: { ...req.auth, userId: String(other) } }, sender);
  t.after(() => sender.emit("close"));
  const ids = [String(new mongoose.Types.ObjectId())];
  req.body.messageIds = ids;
  const filter = { recipient: String(me), _id: { $in: ids }, deliveredAt: { $exists: false } };
  const lookup = t.mock.method(Message, "distinct", async () => [other]);
  const write = t.mock.method(Message, "updateMany", async () => ({ modifiedCount: 1 }));
  await acknowledgeDelivery(req, response());
  assert.deepEqual(lookup.mock.calls[0].arguments, ["sender", filter]);
  const [query, change] = write.mock.calls[0].arguments;
  assert.deepEqual(query, filter);
  assert.ok(change.$set.deliveredAt instanceof Date);
  assert.equal(change.$set.seenAt, undefined);
  assert.equal(sender.lines.at(-1), "data: receipt\n\n");
  lookup.mock.mockImplementation(async () => []);
  const duplicate = response();
  await acknowledgeDelivery(req, duplicate);
  assert.equal(duplicate.body.updated, 0);
  assert.equal(write.mock.callCount(), 1);
});

test("seen receipts apply only to the displayed messages in the matching thread", async (t) => {
  const req = request();
  const ids = [String(new mongoose.Types.ObjectId()), String(new mongoose.Types.ObjectId())];
  req.body.messageIds = ids;
  const write = t.mock.method(Message, "updateMany", async () => ({ modifiedCount: 2 }));
  const read = t.mock.method(Notification, "updateMany", async () => ({ modifiedCount: 2 }));
  t.mock.method(Property, "findById", () => ({ select: async () => ({ owner: String(other) }) }));
  const threadExists = t.mock.method(Message, "exists", async () => true);
  const dealExists = t.mock.method(Deal, "exists", async () => false);
  const res = response();
  await readConversation(req, res);
  assert.equal(res.code, 200);
  assert.equal(threadExists.mock.callCount(), 1);
  assert.equal(dealExists.mock.callCount(), 1);
  const [query, pipeline, options] = write.mock.calls[0].arguments;
  assert.deepEqual(query, {
    _id: { $in: ids }, sender: String(other), recipient: String(me), property: String(home), seenAt: { $exists: false },
  });
  assert.equal(options.updatePipeline, true);
  assert.ok(pipeline[0].$set.seenAt instanceof Date);
  assert.deepEqual(pipeline[0].$set.deliveredAt.$ifNull, ["$deliveredAt", pipeline[0].$set.seenAt]);
  assert.deepEqual(read.mock.calls[0].arguments[0].$or[0], { messageId: { $in: ids } });
});

test("invalid receipt batches are rejected before any updates", async (t) => {
  const write = t.mock.method(Message, "updateMany", async () => ({}));
  for (const ids of [[], [null], ["invalid"], Array(101).fill(String(home))]) {
    const req = request();
    req.body.messageIds = ids;
    for (const handler of [acknowledgeDelivery, readConversation]) {
      const res = response();
      await handler(req, res);
      assert.equal(res.code, 400);
    }
  }
  assert.equal(write.mock.callCount(), 0);
});

test("message delivery wakes the recipient and sender independently of pending push delivery", { timeout: 3000 }, async (t) => {
  const sender = response();
  const recipient = response();
  const req = request();
  streamUpdates(req, sender);
  streamUpdates({ auth: { ...req.auth, userId: String(other) } }, recipient);
  t.after(() => { sender.emit("close"); recipient.emit("close"); });
  t.mock.method(Property, "findById", () => query({ _id: home, owner: other }));
  const create = t.mock.method(Message, "create", async (message) => new Message(message));
  const saved = t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(PushSubscription, "find", () => query([{ endpoint: "https://push.example.test/", keys: {} }]));
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const push = t.mock.method(webPush, "sendNotification", () => pending);
  req.body.text = "Private message for the owner";
  const res = response();
  await sendMessage(req, res);
  assert.equal(res.code, 201);
  assert.equal(recipient.lines.at(-1), "data: message_received\n\n");
  assert.equal(sender.lines.at(-1), "data: sent\n\n");
  const [stored] = create.mock.calls[0].arguments;
  const messageId = stored._id;
  assert.ok(stored.encryptedText);
  assert.equal(stored.text, undefined);
  assert.ok(!JSON.stringify(stored).includes(req.body.text));
  assert.equal(res.body.message.text, req.body.text);
  assert.equal(res.body.message.encryptedText, undefined);
  const [, payload, options] = push.mock.calls[0].arguments;
  assert.ok(!payload.includes(req.body.text));
  assert.ok(!JSON.stringify(saved.mock.calls[0].arguments).includes(req.body.text));
  assert.equal(saved.mock.calls[0].arguments[0].messageId, messageId);
  assert.equal(JSON.parse(payload).messageId, String(messageId));
  assert.equal(JSON.parse(payload).url, "/messages");
  assert.equal(options.urgency, "high");
  finish();
  recipient.emit("close");
  publishUpdate(other, "read");
  assert.equal(recipient.lines.length, 2);

  const listing = { _id: home, owner: other, title: "Home" };
  const tenant = { _id: me, firstName: "Tenant" };
  const row = new Message(stored).toObject();
  t.mock.method(Message, "find", () => query([row]));
  t.mock.method(Message, "exists", async () => true);
  t.mock.method(Deal, "exists", async () => false);
  t.mock.method(User, "findById", () => query(tenant));
  const incoming = request();
  incoming.auth.userId = String(other);
  incoming.query.participant = String(me);
  const chat = response();
  await conversation(incoming, chat);
  assert.equal(chat.body.messages[0].text, req.body.text);
  assert.equal(chat.body.messages[0].encryptedText, undefined);

  t.mock.method(Message, "aggregate", async () => [{ _id: { property: home, other: me }, latest: row }]);
  t.mock.method(Notification, "aggregate", async () => []);
  t.mock.method(User, "find", () => query([tenant]));
  t.mock.method(Property, "find", () => query([listing]));
  const inbox = response();
  await conversations(incoming, inbox);
  assert.equal(inbox.body.conversations[0].lastMessage, req.body.text);
  assert.ok(!JSON.stringify(inbox.body).includes(row.encryptedText));
});

test("chat image uploads are encrypted and downloadable only by conversation participants", async (t) => {
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  let storedCiphertext;
  t.mock.method(chatImageStorage, "configured", () => true);
  t.mock.method(chatImageStorage, "uploadEncrypted", async (messageId, index, ciphertext) => {
    storedCiphertext = ciphertext;
    return `letsrento/chat/${messageId}_${index}.bin`;
  });
  t.mock.method(chatImageStorage, "downloadEncrypted", async () => storedCiphertext);
  const req = request();
  req.body = { text: "" };
  req.files = [{ buffer: image, mimetype: "image/png", size: image.length }];
  t.mock.method(Property, "findById", () => query({ _id: home, owner: other }));
  const create = t.mock.method(Message, "create", async (record) => new Message(record));
  t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(PushSubscription, "find", () => query([]));

  const sent = response();
  await sendMessage(req, sent);

  assert.equal(sent.code, 201);
  assert.equal(sent.body.message.kind, "image");
  assert.equal(sent.body.message.text, "");
  assert.deepEqual(sent.body.message.attachments, [{ index: 0, mimeType: "image/png", size: image.length }]);
  const stored = create.mock.calls[0].arguments[0];
  assert.ok(stored.attachments[0].cloudinaryPublicId);
  assert.notDeepEqual(storedCiphertext, image);

  const savedMessage = new Message(stored).toObject();
  const lookup = t.mock.method(Message, "findOne", () => query(savedMessage));
  const imageResponse = response();
  await getMessageImage({
    auth: { userId: String(me) },
    params: { propertyId: String(home), messageId: String(savedMessage._id), attachmentIndex: "0" },
  }, imageResponse);
  assert.deepEqual(imageResponse.sent, image);
  assert.deepEqual(lookup.mock.calls[0].arguments[0].$or, [{ sender: String(me) }, { recipient: String(me) }]);

  t.mock.method(Message, "find", () => query([savedMessage]));
  t.mock.method(User, "findById", () => query({ _id: other, firstName: "Owner" }));
  const chat = response();
  await conversation(req, chat);
  assert.deepEqual(chat.body.messages[0].attachments, [{ index: 0, mimeType: "image/png", size: image.length }]);
  assert.equal(JSON.stringify(chat.body).includes("encryptedData"), false);
});

test("chat image sends fall back to encrypted database storage when remote upload fails", async (t) => {
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  t.mock.method(chatImageStorage, "configured", () => true);
  t.mock.method(chatImageStorage, "uploadEncrypted", async () => {
    throw Object.assign(new Error("Remote image storage unavailable"), { http_code: 503 });
  });
  const req = request();
  req.body = { text: "" };
  req.files = [{ buffer: image, mimetype: "image/png", size: image.length }];
  t.mock.method(Property, "findById", () => query({ _id: home, owner: other }));
  const create = t.mock.method(Message, "create", async (record) => new Message(record));
  t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(PushSubscription, "find", () => query([]));
  t.mock.method(console, "error", () => {});

  const sent = response();
  await sendMessage(req, sent);

  assert.equal(sent.code, 201);
  const stored = create.mock.calls[0].arguments[0];
  assert.equal(stored.attachments[0].cloudinaryPublicId, undefined);
  assert.ok(Buffer.isBuffer(stored.attachments[0].encryptedData));
  const savedMessage = new Message(stored).toObject();
  t.mock.method(Message, "findOne", () => query(savedMessage));
  const imageResponse = response();
  await getMessageImage({
    auth: { userId: String(me) },
    params: { propertyId: String(home), messageId: String(stored._id), attachmentIndex: "0" },
  }, imageResponse);
  assert.deepEqual(imageResponse.sent, image);
});

test("a missing or malformed message key never allows a plaintext write", async (t) => {
  const key = process.env.MESSAGE_ENCRYPTION_KEY;
  t.after(() => { process.env.MESSAGE_ENCRYPTION_KEY = key; });
  const create = t.mock.method(Message, "create", async () => ({}));
  t.mock.method(Property, "findById", () => query({ _id: home, owner: other }));
  for (const value of ["", "broken", "x".repeat(64)]) {
    process.env.MESSAGE_ENCRYPTION_KEY = value;
    const req = request();
    req.body.text = "Keep this private";
    const res = response();
    await sendMessage(req, res);
    assert.equal(res.code, 503);
    assert.equal(create.mock.callCount(), 0);
  }
});

test("expired push subscriptions are removed", async (t) => {
  t.mock.method(PushSubscription, "find", () => query([{ _id: home, endpoint: "https://push.example.test/" }]));
  t.mock.method(webPush, "sendNotification", async () => { throw Object.assign(new Error("Gone"), { statusCode: 410 }); });
  const remove = t.mock.method(PushSubscription, "deleteOne", async () => {});
  await sendPushNotification({ recipient: me, type: "message_received", actor: other, property: home });
  assert.deepEqual(remove.mock.calls[0].arguments[0], { _id: home });
});
