const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const mongoose = require("mongoose");
// web-push exports immutable methods. Load an isolated transport in this test process.
const webPush = { ...require("web-push"), sendNotification: async () => { throw new Error("Unexpected push"); } };
require.cache[require.resolve("web-push")].exports = webPush;
const keys = webPush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;
const jwt = require("jsonwebtoken");
const authenticate = require("../middleware/auth.middleware");
const Property = require("../models/Property");
const User = require("../models/User");
const Message = require("../models/Message");
const Notification = require("../models/Notification");
const PushSubscription = require("../models/PushSubscription");
const { listProperties, getProperty } = require("../controllers/property.controller");
const { sendMessage, conversations, readConversation, acknowledgeDelivery } = require("../controllers/message.controller");
const { listMyOrders } = require("../controllers/deal.controller");
const Deal = require("../models/Deal");
const { streamUpdates, publishUpdate } = require("../services/live.service");
const { sendPushNotification } = require("../services/push.service");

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
  json(data) { this.body = data; },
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
    property: { $in: [home] }, status: { $in: ["pending", "accepted", "confirmed"] },
  });
});

test("inbox maps unread counts to the right conversation and tolerates removed listings", async (t) => {
  const id = { property: home, other };
  t.mock.method(Message, "aggregate", async () => [
    { _id: id, sender: other, lastMessage: "Hello" },
    { _id: { property: new mongoose.Types.ObjectId(), other }, sender: me },
  ]);
  t.mock.method(Notification, "aggregate", async () => [{ _id: id, count: 3 }]);
  t.mock.method(User, "find", () => query([{ _id: other, firstName: "Test" }]));
  t.mock.method(Property, "find", () => query([{ _id: home, title: "Home", owner: other }]));
  const res = response();
  await conversations(request(), res);
  assert.equal(res.body.conversations.length, 1);
  assert.equal(res.body.conversations[0].unread, 3);
  assert.equal(res.body.conversations[0].sentByMe, false);
  const update = t.mock.method(Notification, "updateMany", async () => ({ modifiedCount: 3 }));
  await readConversation(request(), response());
  assert.deepEqual(update.mock.calls[0].arguments[0], {
    recipient: String(me), actor: String(other), property: String(home), type: "message_received", readAt: { $exists: false },
  });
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
  await readConversation(req, response());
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
  const messageId = new mongoose.Types.ObjectId();
  t.mock.method(Message, "create", async (message) => ({ ...message, _id: messageId }));
  const saved = t.mock.method(Notification, "create", async () => ({}));
  t.mock.method(PushSubscription, "find", () => query([{ endpoint: "https://push.example.test/", keys: {} }]));
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const push = t.mock.method(webPush, "sendNotification", () => pending);
  req.body.text = "Hello";
  const res = response();
  await sendMessage(req, res);
  assert.equal(res.code, 201);
  assert.equal(recipient.lines.at(-1), "data: message_received\n\n");
  assert.equal(sender.lines.at(-1), "data: sent\n\n");
  const [, payload, options] = push.mock.calls[0].arguments;
  assert.equal(saved.mock.calls[0].arguments[0].messageId, messageId);
  assert.equal(JSON.parse(payload).messageId, String(messageId));
  assert.equal(JSON.parse(payload).url, "/messages/chat?propertyId=" + home + "&participant=" + me);
  assert.equal(options.urgency, "high");
  finish();
  recipient.emit("close");
  publishUpdate(other, "read");
  assert.equal(recipient.lines.length, 2);
});

test("expired push subscriptions are removed", async (t) => {
  t.mock.method(PushSubscription, "find", () => query([{ _id: home, endpoint: "https://push.example.test/" }]));
  t.mock.method(webPush, "sendNotification", async () => { throw Object.assign(new Error("Gone"), { statusCode: 410 }); });
  const remove = t.mock.method(PushSubscription, "deleteOne", async () => {});
  await sendPushNotification({ recipient: me, type: "message_received", actor: other, property: home });
  assert.deepEqual(remove.mock.calls[0].arguments[0], { _id: home });
});
