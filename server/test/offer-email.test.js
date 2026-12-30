const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createOfferEmail, sendOfferEmails } = require("../services/email.service");

test("createOfferEmail builds safe escaped HTML and text templates", () => {
  const tpl = createOfferEmail({
    eyebrow: "New rental offer",
    heading: "You received a new offer",
    message: "Alice sent an offer.",
    subject: "New offer | LetsRento",
    propertyTitle: "<b>Sunrise PG</b>",
    locationText: "Kogilu, Bengaluru",
    offerAmount: 7500,
    securityDeposit: 5000,
    sharingType: "double",
    moveInDate: "2027-01-15",
    offerNote: "<script>alert(1)</script> Interested",
    ctaLabel: "Review offer",
    ctaUrl: "https://letsrento.vercel.app/messages/chat?propertyId=123",
  });
  assert.equal(tpl.subject, "New offer | LetsRento");
  assert.ok(!tpl.htmlContent.includes("<script>"));
  assert.ok(tpl.htmlContent.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(tpl.htmlContent.includes("&lt;b&gt;Sunrise PG&lt;/b&gt;"));
  assert.ok(tpl.textContent.includes("Double sharing"));
  assert.ok(tpl.textContent.includes("7,500/month"));
});

test("sendOfferEmails delivers both owner and renter emails via Brevo", async (t) => {
  const env = process.env;
  process.env = {
    ...env,
    BREVO_API_KEY: "test-brevo-key",
    BREVO_SENDER_EMAIL: "noreply@letsrento.com",
    BREVO_SENDER_NAME: "LetsRento",
    DONATION_RETURN_ORIGIN: "https://letsrento.vercel.app",
  };
  t.after(() => { process.env = env; });

  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body), headers: options.headers });
    return { ok: true, status: 201, json: async () => ({ messageId: "msg-1" }) };
  });

  const result = await sendOfferEmails({
    owner: { _id: "owner1", firstName: "Ravi", lastName: "Kumar", email: "owner@example.com" },
    renter: { _id: "renter1", firstName: "Ayush", lastName: "Sharma", email: "renter@example.com" },
    property: { _id: "prop1", title: "Penguin Residency", locality: "Kogilu", city: "Bengaluru" },
    deal: { renter: "renter1", offerAmount: 7000, securityDeposit: 3000, sharingType: "double", offerNote: "Moving in next week" },
  });

  assert.equal(result.ownerSent, true);
  assert.equal(result.renterSent, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(calls[0].headers["api-key"], "test-brevo-key");
  const recipients = calls.map((c) => c.body.to[0].email).sort();
  assert.deepEqual(recipients, ["owner@example.com", "renter@example.com"]);
  const ownerEmail = calls.find((c) => c.body.to[0].email === "owner@example.com");
  const renterEmail = calls.find((c) => c.body.to[0].email === "renter@example.com");
  assert.match(ownerEmail.body.subject, /New offer of ₹7,000/);
  assert.match(renterEmail.body.subject, /Offer sent for Penguin Residency/);
});
