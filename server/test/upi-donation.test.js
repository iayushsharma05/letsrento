const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const Deal = require("../models/Deal");
const Property = require("../models/Property");
const User = require("../models/User");
const Donation = require("../models/Donation");
const Notification = require("../models/Notification");

mock.method(require("../services/push.service"), "sendPushNotification", async () => {});

const {
  buildUpiUri,
  getUpiConfig,
  createUpiDonation,
  submitUpiUtr,
  listAdminDonations,
  verifyAdminUpiDonation,
  getDonationStatus,
} = require("../controllers/payment.controller");

const dealId = "a".repeat(24);
const donationId = "b".repeat(24);

function makeRes() {
  return {
    code: 200,
    body: null,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function setupDeal(t) {
  const env = process.env;
  process.env = { ...env, UPI_ID: "letsrento@okaxis", UPI_PAYEE_NAME: "LetsRento" };
  t.after(() => { process.env = env; });
  t.mock.method(Deal, "findById", async () => ({ _id: dealId, renter: "tenant", property: "home", status: "confirmed" }));
  t.mock.method(Property, "findById", () => ({ select: async () => ({ _id: "home", owner: "owner" }) }));
  t.mock.method(Notification, "create", async (data) => data);
}

test("buildUpiUri creates a valid NPCI UPI intent link with exact amount", () => {
  const uri = buildUpiUri({
    upiId: "letsrento@okaxis",
    payeeName: "LetsRento",
    amount: 500,
    reference: "LRABC1234567",
    note: "LetsRento donation LRABC1234567",
  });
  assert.ok(uri.startsWith("upi://pay?"));
  assert.match(uri, /pa=letsrento%40okaxis/);
  assert.match(uri, /pn=LetsRento/);
  assert.match(uri, /am=500\.00/);
  assert.match(uri, /cu=INR/);
  assert.match(uri, /tr=LRABC1234567/);
});

test("createUpiDonation refuses when UPI_ID is missing or invalid", async (t) => {
  const env = process.env;
  process.env = { ...env, UPI_ID: "" };
  t.after(() => { process.env = env; });
  assert.equal(getUpiConfig().configured, false);
  const res = makeRes();
  await createUpiDonation({ auth: { userId: "tenant" }, params: { dealId }, body: { amount: 500 } }, res);
  assert.equal(res.code, 503);
  assert.match(res.body.message, /UPI_ID/);
});

test("createUpiDonation creates pending UPI donation with QR URI and zero Cashfree dependency", async (t) => {
  setupDeal(t);
  t.mock.method(Donation, "findOne", async () => null);
  t.mock.method(Donation, "create", async (data) => ({ ...data, _id: donationId }));
  const res = makeRes();
  await createUpiDonation({ auth: { userId: "tenant" }, params: { dealId }, body: { amount: 1000 } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.donation.paymentMethod, "upi");
  assert.equal(res.body.donation.status, "pending");
  assert.equal(res.body.donation.amount, 1000);
  assert.ok(res.body.upi.upiUri.startsWith("upi://pay?"));
  assert.match(res.body.upi.upiUri, /am=1000\.00/);
});

test("submitUpiUtr validates format, blocks duplicates, and never auto-marks paid", async (t) => {
  setupDeal(t);
  const resBad = makeRes();
  await submitUpiUtr({ auth: { userId: "tenant" }, params: { dealId }, body: { utr: "123" } }, resBad);
  assert.equal(resBad.code, 400);

  const pendingUpi = {
    _id: donationId, deal: dealId, property: "home", donor: "tenant",
    paymentMethod: "upi", amount: 500, status: "pending", upiReference: "LRTEST123456",
  };
  t.mock.method(Donation, "findOne", (query) => {
    if (query.utr) return { select: () => ({ lean: async () => ({ _id: "other" }) }) };
    return Promise.resolve(pendingUpi);
  });
  const resDup = makeRes();
  await submitUpiUtr({ auth: { userId: "tenant" }, params: { dealId }, body: { utr: "436512345678" } }, resDup);
  assert.equal(resDup.code, 409);
  assert.match(resDup.body.message, /already been submitted/);

  t.mock.method(Donation, "findOne", (query) => {
    if (query.utr) return { select: () => ({ lean: async () => null }) };
    return Promise.resolve(pendingUpi);
  });
  t.mock.method(Donation, "findOneAndUpdate", async (_, update) => ({ ...pendingUpi, ...update.$set }));
  const resOk = makeRes();
  await submitUpiUtr({ auth: { userId: "tenant" }, params: { dealId }, body: { utr: "4365 1234 5678" } }, resOk);
  assert.equal(resOk.code, 200);
  assert.equal(resOk.body.donation.status, "pending_verification");
  assert.equal(resOk.body.donation.utr, "436512345678");
});

test("getDonationStatus returns UPI payload without calling Cashfree", async (t) => {
  setupDeal(t);
  t.mock.method(Donation, "findOne", async () => ({
    _id: donationId, paymentMethod: "upi", amount: 500, status: "pending", upiReference: "LRTEST123456",
  }));
  const res = makeRes();
  await getDonationStatus({ auth: { userId: "tenant" }, params: { dealId } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.upiConfigured, true);
  assert.equal(res.body.donation.paymentMethod, "upi");
  assert.ok(res.body.upi.upiUri.startsWith("upi://pay?"));
});

test("admin payment endpoints reject non-admins and verify UPI donations strictly", async (t) => {
  setupDeal(t);
  t.mock.method(User, "findById", () => ({ select: () => ({ lean: async () => ({ role: "tenant" }) }) }));
  const resDenied = makeRes();
  await listAdminDonations({ auth: { userId: "tenant" }, query: {} }, resDenied);
  assert.equal(resDenied.code, 403);

  t.mock.method(User, "findById", () => ({ select: () => ({ lean: async () => ({ role: "admin" }) }) }));
  t.mock.method(Donation, "findOneAndUpdate", async (query, update) => {
    assert.equal(query.paymentMethod, "upi");
    assert.equal(query.status, "pending_verification");
    return {
      _id: donationId, donor: "tenant", property: "home",
      paymentMethod: "upi", amount: 500, utr: "436512345678", ...update.$set,
    };
  });

  const resApprove = makeRes();
  await verifyAdminUpiDonation(
    { auth: { userId: "admin" }, params: { donationId }, body: { action: "approve" } },
    resApprove
  );
  assert.equal(resApprove.code, 200);
  assert.equal(resApprove.body.donation.status, "paid");

  const resReject = makeRes();
  await verifyAdminUpiDonation(
    { auth: { userId: "admin" }, params: { donationId }, body: { action: "reject", reason: "Not received in bank" } },
    resReject
  );
  assert.equal(resReject.code, 200);
  assert.equal(resReject.body.donation.status, "rejected");
  assert.equal(resReject.body.donation.rejectionReason, "Not received in bank");
});

test("createUpiDonation accepts custom whole-rupee amounts and rejects invalid values", async (t) => {
  setupDeal(t);
  t.mock.method(Donation, "findOne", async () => null);
  t.mock.method(Donation, "create", async (data) => ({ ...data, _id: donationId }));

  for (const validAmount of [1, 250, 1234, 100000]) {
    const res = makeRes();
    await createUpiDonation({ auth: { userId: "tenant" }, params: { dealId }, body: { amount: validAmount } }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.donation.amount, validAmount);
    assert.match(res.body.upi.upiUri, new RegExp(`am=${validAmount}\\.00`));
  }

  for (const invalidAmount of [0, -50, 99.5, 100001, "abc", ""]) {
    const res = makeRes();
    await createUpiDonation({ auth: { userId: "tenant" }, params: { dealId }, body: { amount: invalidAmount } }, res);
    assert.equal(res.code, 400);
  }
});
