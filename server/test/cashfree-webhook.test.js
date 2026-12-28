const { createHmac } = require("node:crypto");
const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const Donation = require("../models/Donation");
const Notification = require("../models/Notification");
const cashfree = require("../services/cashfree.service");

mock.method(require("../services/push.service"), "sendPushNotification", async () => {});
const getOrder = mock.method(cashfree, "getCashfreeOrder", async () => ({
  order_id: "lr_" + "b".repeat(32),
  order_amount: 500,
  order_currency: "INR",
  order_status: "PAID",
}));
const { cashfreePaymentWebhook } = require("../controllers/payment.controller");

const secret = "local-webhook-test-secret";
const timestamp = "1746427759733";
const orderId = "lr_" + "b".repeat(32);
const donation = {
  _id: "donation",
  cashfreeOrderId: orderId,
  donor: "tenant",
  property: "home",
  amount: 500,
  status: "pending",
};

function request(payload, signatureTimestamp = timestamp) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = createHmac("sha256", secret)
    .update(signatureTimestamp)
    .update(rawBody)
    .digest("base64");
  return {
    body: rawBody,
    get(name) {
      return name === "x-webhook-timestamp" ? signatureTimestamp
        : name === "x-webhook-signature" ? signature
          : undefined;
    },
  };
}

function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const successEvent = {
  type: "PAYMENT_SUCCESS_WEBHOOK",
  data: {
    order: { order_id: orderId, order_amount: 500, order_currency: "INR" },
    payment: { payment_status: "SUCCESS" },
  },
};

test("Cashfree success webhooks verify signatures and atomically mark donations paid", async (t) => {
  const env = process.env;
  process.env = { ...env, CASHFREE_SECRET_KEY: secret };
  t.after(() => { process.env = env; });
  getOrder.mock.resetCalls();
  t.mock.method(Donation, "findOne", async () => donation);
  const update = t.mock.method(Donation, "findOneAndUpdate", async (_filter, change) => ({
    ...donation, ...change.$set,
  }));
  const createNotification = t.mock.method(Notification, "create", async (record) => record);

  const res = response();
  await cashfreePaymentWebhook(request(successEvent), res);

  assert.equal(res.code, 200);
  assert.equal(res.body.received, true);
  assert.equal(getOrder.mock.callCount(), 1);
  assert.equal(update.mock.calls[0].arguments[0].status, "pending");
  assert.equal(update.mock.calls[0].arguments[1].$set.status, "paid");
  assert.equal(createNotification.mock.calls[0].arguments[0].recipient, donation.donor);
});

test("invalid webhook signatures never read or update donation records", async (t) => {
  const env = process.env;
  process.env = { ...env, CASHFREE_SECRET_KEY: secret };
  t.after(() => { process.env = env; });
  const read = t.mock.method(Donation, "findOne", async () => donation);
  const update = t.mock.method(Donation, "findOneAndUpdate", async () => donation);
  const req = request(successEvent);
  req.get = (name) => name === "x-webhook-timestamp" ? timestamp
    : name === "x-webhook-signature" ? Buffer.alloc(32).toString("base64")
      : undefined;

  const res = response();
  await cashfreePaymentWebhook(req, res);

  assert.equal(res.code, 401);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
});

test("duplicate Cashfree success events do not verify or process a paid donation again", async (t) => {
  const env = process.env;
  process.env = { ...env, CASHFREE_SECRET_KEY: secret };
  t.after(() => { process.env = env; });
  getOrder.mock.resetCalls();
  t.mock.method(Donation, "findOne", async () => ({ ...donation, status: "paid" }));
  const update = t.mock.method(Donation, "findOneAndUpdate", async () => donation);

  const res = response();
  await cashfreePaymentWebhook(request(successEvent), res);

  assert.equal(res.code, 200);
  assert.equal(getOrder.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
});
