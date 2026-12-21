const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const User = require("../models/User");
const Donation = require("../models/Donation");
const Notification = require("../models/Notification");
const cashfree = require("../services/cashfree.service");

// Stub outbound services before the controller imports them.
mock.method(require("../services/push.service"), "sendPushNotification", async () => {});
const createOrder = mock.method(cashfree, "createCashfreeOrder", async (order) => ({
  ...order, payment_session_id: "session",
}));
const getOrder = mock.method(cashfree, "getCashfreeOrder", async () => {
  throw new Error("Unexpected order lookup");
});
const { createDonationOrder, getDonationStatus } = require("../controllers/payment.controller");

const frontend = "https://letsrento.vercel.app";
const dealId = "a".repeat(24);
const request = { auth: { userId: "tenant" }, params: { dealId }, body: { amount: 500 } };

function setup(t, existing = null) {
  const env = process.env;
  process.env = { ...env, CLIENT_URL: "http://localhost:5173", DONATION_RETURN_ORIGIN: frontend };
  t.after(() => { process.env = env; });
  createOrder.mock.resetCalls();
  t.mock.method(Deal, "findById", async () => ({ _id: dealId, renter: "tenant", property: "home", status: "confirmed" }));
  t.mock.method(Property, "findById", () => ({ select: async () => ({ _id: "home", owner: "owner" }) }));
  t.mock.method(User, "findById", () => ({ select: async () => ({ _id: "tenant", phone: "9000000000" }) }));
  t.mock.method(Donation, "findOne", async () => existing);
  t.mock.method(Donation, "create", async (data) => ({ ...data, save: async () => {} }));
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
}

test("checkout returns to the public chat with Cashfree's order placeholder intact", async (t) => {
  const res = setup(t);
  await createDonationOrder(request, res);
  assert.equal(res.code, 200);
  const order = createOrder.mock.calls[0].arguments[0];
  assert.equal(order.order_meta.return_url,
    frontend + "/messages/chat?propertyId=home&participant=owner&cashfree_order_id={order_id}");
});

test("legacy CLIENT_URL lists skip localhost even when it comes first", async (t) => {
  const res = setup(t);
  delete process.env.DONATION_RETURN_ORIGIN;
  process.env.CLIENT_URL = "http://localhost:5173, https://127.0.0.1, " + frontend;
  await createDonationOrder(request, res);
  assert.equal(res.code, 200);
  assert.equal(new URL(createOrder.mock.calls[0].arguments[0].order_meta.return_url).origin, frontend);
});

test("invalid or local return origins never start checkout", async (t) => {
  const res = setup(t);
  for (const origin of ["", "invalid", "https://localhost:5173", "https://[::1]", "http://example.com"]) {
    process.env.DONATION_RETURN_ORIGIN = origin;
    await createDonationOrder(request, res);
    assert.equal(res.code, 503);
  }
  assert.equal(createOrder.mock.callCount(), 0);
  assert.equal(Donation.create.mock.callCount(), 0);
});

const pending = {
  _id: "donation", donor: "tenant", amount: 500, status: "pending",
  cashfreeOrderId: "lr_" + "b".repeat(32), paymentSessionId: "session",
};
const order = { order_id: pending.cashfreeOrderId, order_amount: 500, order_currency: "INR" };

test("resume only reuses an active session with the correct origin", async (t) => {
  const res = setup(t, pending);
  for (const origin of ["http://localhost:5173", frontend]) {
    getOrder.mock.mockImplementationOnce(async () => ({
      ...order, order_status: "ACTIVE", order_meta: { return_url: origin + "/messages/chat" },
    }));
    await createDonationOrder(request, res);
    assert.equal(res.body.paymentSessionId, origin === frontend ? "session" : undefined);
    assert.equal(res.body.success, origin === frontend);
  }
  assert.equal(createOrder.mock.callCount(), 0);
});

test("reopening chat verifies a completed order after a missed redirect", async (t) => {
  const res = setup(t, pending);
  getOrder.mock.mockImplementationOnce(async () => ({ ...order, order_status: "PAID" }));
  t.mock.method(Donation, "findOneAndUpdate", async (_, update) => ({ ...pending, ...update.$set }));
  t.mock.method(Notification, "create", async (data) => data);
  await getDonationStatus(request, res);
  assert.equal(res.body.donation.status, "paid");
  assert.equal(Notification.create.mock.calls[0].arguments[0].recipient, pending.donor);
  assert.equal(createOrder.mock.callCount(), 0);
});
