const { createHmac, randomUUID, timingSafeEqual } = require("crypto");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Donation = require("../models/Donation");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");
const {
  CashfreeConfigurationError,
  CashfreeUnavailableError,
  createCashfreeOrder,
  getCashfreeOrder,
} = require("../services/cashfree.service");

const donationAmounts = new Set([500, 1000, 1500, 2000]);
class DonationReturnUrlConfigurationError extends Error {}

const getDonationReturnOrigin = () => {
  const configured = process.env.DONATION_RETURN_ORIGIN?.trim();
  const origins = configured ? [configured] : (process.env.CLIENT_URL || "").split(",");
  for (const value of origins) {
    if (!URL.canParse(value.trim())) continue;
    const url = new URL(value.trim());
    const host = url.hostname.replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) continue;
    if (/^(?:localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1\]|\[::\])$/.test(host)) continue;
    return url.origin;
  }
  throw new DonationReturnUrlConfigurationError("Set DONATION_RETURN_ORIGIN to the public HTTPS frontend origin.");
};

const donationView = (donation) => ({
  amount: donation.amount,
  status: donation.status,
  paidAt: donation.paidAt || null,
});

const loadConfirmedDeal = async (dealId, userId) => {
  if (!mongoose.isValidObjectId(dealId)) return { error: { status: 400, message: "Invalid deal." } };
  const deal = await Deal.findById(dealId);
  if (!deal) return { error: { status: 404, message: "Deal not found." } };
  if (deal.status !== "confirmed") return { error: { status: 409, message: "Donations are available after the deal is confirmed." } };
  const property = await Property.findById(deal.property).select("owner title");
  if (!property) return { error: { status: 404, message: "Property not found." } };
  const isOwner = String(property.owner) === String(userId);
  const isRenter = String(deal.renter) === String(userId);
  if (!isOwner && !isRenter) return { error: { status: 403, message: "Only the deal participants can donate." } };
  return { deal, property, isOwner };
};

const cashfreeErrorResponse = (res, error) => {
  if (error instanceof CashfreeConfigurationError) {
    return res.status(503).json({ success: false, message: error.message });
  }
  if (error instanceof CashfreeUnavailableError) {
    return res.status(502).json({ success: false, message: "Cashfree sandbox is temporarily unavailable. Try again." });
  }
  console.error("Cashfree payment request failed:", error?.name || "Error");
  return res.status(502).json({ success: false, message: "Could not verify the Cashfree payment. Try again." });
};

const getDonationStatus = async (req, res) => {
  try {
    const context = await loadConfirmedDeal(req.params.dealId, req.auth.userId);
    if (context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });
    const donation = await Donation.findOne({ deal: context.deal._id, donor: req.auth.userId });
    // A mobile browser may never have made it back from the payment page.
    if (donation?.status === "pending") return verifyStoredDonation(donation, res);
    return res.json({ success: true, donation: donation ? donationView(donation) : null });
  } catch (error) {
    console.error("Donation status lookup failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load donation status." });
  }
};

const createDonationOrder = async (req, res) => {
  const amount = Number(req.body.amount);
  if (!donationAmounts.has(amount)) {
    return res.status(400).json({ success: false, message: "Choose a donation of ₹500, ₹1,000, ₹1,500, or ₹2,000." });
  }

  let context;
  let donation;
  try {
    context = await loadConfirmedDeal(req.params.dealId, req.auth.userId);
    if (context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });

    const user = await User.findById(req.auth.userId).select("firstName lastName email phone mobile");
    const phoneDigits = String(user?.mobile || user?.phone || "").replace(/\D/g, "");
    const localPhone = phoneDigits.length === 12 && phoneDigits.startsWith("91") ? phoneDigits.slice(2) : phoneDigits;
    if (!user || !/^[6-9]\d{9}$/.test(localPhone)) {
      return res.status(400).json({ success: false, message: "Add a valid Indian mobile number to your profile before making a donation." });
    }

    const existing = await Donation.findOne({ deal: context.deal._id, donor: req.auth.userId });
    if (existing?.status === "paid") {
      return res.status(409).json({ success: false, message: "Your donation for this deal has already been received." });
    }
    const returnOrigin = getDonationReturnOrigin();
    if (existing?.status === "pending") {
      return verifyStoredDonation(existing, res, returnOrigin);
    }
    if (existing?.status === "creating" && Date.now() - existing.updatedAt.getTime() < 30000) {
      return res.status(409).json({ success: false, message: "Your donation checkout is being prepared. Please try again shortly." });
    }

    const cashfreeOrderId = `lr_${randomUUID().replace(/-/g, "")}`;
    if (existing) {
      donation = await Donation.findOneAndUpdate(
        { _id: existing._id, status: existing.status, updatedAt: existing.updatedAt },
        {
          $set: { status: "creating", cashfreeOrderId, amount, property: context.property._id },
          $unset: { paymentSessionId: "", paidAt: "" },
        },
        { returnDocument: "after", runValidators: true }
      );
      if (!donation) return res.status(409).json({ success: false, message: "A donation is already being processed. Refresh and try again." });
    } else {
      try {
        donation = await Donation.create({
          deal: context.deal._id,
          property: context.property._id,
          donor: req.auth.userId,
          cashfreeOrderId,
          amount,
          status: "creating",
        });
      } catch (error) {
        if (error.code === 11000) {
          return res.status(409).json({ success: false, message: "A donation is already being processed. Refresh and try again." });
        }
        throw error;
      }
    }

    const returnUrl = `${returnOrigin}/payments?cashfree_order_id={order_id}`;
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").slice(0, 100);
    const order = {
      order_id: cashfreeOrderId,
      order_amount: amount,
      order_currency: "INR",
      customer_details: {
        customer_id: String(user._id),
        customer_name: fullName || undefined,
        customer_phone: localPhone,
        ...(user.email ? { customer_email: user.email } : {}),
      },
      order_meta: { return_url: returnUrl },
      order_note: "Optional donation to LetsRento",
    };

    let cashfreeOrder;
    try {
      cashfreeOrder = await createCashfreeOrder(order, randomUUID());
    } catch (error) {
      await Donation.updateOne({ _id: donation._id, status: "creating" }, { $set: { status: "failed" } });
      return cashfreeErrorResponse(res, error);
    }
    if (cashfreeOrder.order_id !== cashfreeOrderId || typeof cashfreeOrder.payment_session_id !== "string") {
      await Donation.updateOne({ _id: donation._id, status: "creating" }, { $set: { status: "failed" } });
      return res.status(502).json({ success: false, message: "Cashfree returned an invalid checkout session." });
    }

    donation.paymentSessionId = cashfreeOrder.payment_session_id;
    donation.status = "pending";
    await donation.save();
    return res.json({
      success: true,
      paymentSessionId: donation.paymentSessionId,
      orderId: donation.cashfreeOrderId,
      donation: donationView(donation),
    });
  } catch (error) {
    if (donation?._id && donation.status === "creating") {
      await Donation.updateOne({ _id: donation._id, status: "creating" }, { $set: { status: "failed" } });
    }
    if (error instanceof DonationReturnUrlConfigurationError) {
      return res.status(503).json({ success: false, message: error.message });
    }
    if (error instanceof CashfreeConfigurationError) return cashfreeErrorResponse(res, error);
    console.error("Donation order creation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not start the donation checkout." });
  }
};

const verifyDonationOrder = async (req, res) => {
  try {
    const orderId = String(req.params.orderId || "");
    if (!/^lr_[a-f0-9]{32}$/.test(orderId)) return res.status(400).json({ success: false, message: "Invalid donation order." });
    const donation = await Donation.findOne({ cashfreeOrderId: orderId, donor: req.auth.userId });
    if (!donation) return res.status(404).json({ success: false, message: "Donation order not found." });
    const returnContext = await loadDonationReturnContext(donation, req.auth.userId);
    if (!returnContext) return res.status(403).json({ success: false, message: "You cannot access this donation." });
    return verifyStoredDonation(donation, res, undefined, returnContext);
  } catch (error) {
    return cashfreeErrorResponse(res, error);
  }
};

const loadDonationReturnContext = async (donation, userId) => {
  const [deal, property] = await Promise.all([
    Deal.findById(donation.deal).select("renter property"),
    Property.findById(donation.property).select("owner"),
  ]);
  if (!deal || !property || String(deal.property) !== String(property._id)) return null;
  const isOwner = String(property.owner) === String(userId);
  const isRenter = String(deal.renter) === String(userId);
  if (!isOwner && !isRenter) return null;
  return {
    propertyId: String(property._id),
    participantId: String(isOwner ? deal.renter : property.owner),
  };
};

const verifyStoredDonation = async (donation, res, resumeOrigin, returnContext) => {
  try {
    const contextResponse = returnContext ? { returnContext } : {};
    if (donation.status === "paid") return res.json({ success: true, donation: donationView(donation), ...contextResponse });

    const order = await getCashfreeOrder(donation.cashfreeOrderId);
    if (
      order.order_id !== donation.cashfreeOrderId
      || Number(order.order_amount) !== donation.amount
      || order.order_currency !== "INR"
    ) {
      console.error("Cashfree donation order did not match its stored record.");
      return res.status(502).json({ success: false, message: "Cashfree payment details could not be verified." });
    }

    if (order.order_status === "PAID") {
      const paidDonation = await Donation.findOneAndUpdate(
        { _id: donation._id, cashfreeOrderId: donation.cashfreeOrderId, status: { $ne: "paid" } },
        { $set: { status: "paid", paidAt: new Date() } },
        { returnDocument: "after" }
      );
      if (paidDonation) {
        const notificationCreated = await notifyUser({
          recipient: donation.donor,
          actor: donation.donor,
          property: donation.property,
          type: "donation_received",
          text: `Your ₹${donation.amount.toLocaleString("en-IN")} LetsRento donation was received.`,
        });
        return res.json({
          success: true,
          donation: donationView(paidDonation),
          ...contextResponse,
          notificationWarning: notificationCreated ? undefined : "Donation received, but its notification could not be saved.",
        });
      }
      const latestDonation = await Donation.findById(donation._id);
      return res.json({ success: true, donation: donationView(latestDonation), ...contextResponse });
    }

    if (["EXPIRED", "TERMINATED"].includes(order.order_status)) {
      await Donation.updateOne(
        { _id: donation._id, cashfreeOrderId: donation.cashfreeOrderId, status: "pending" },
        { $set: { status: "failed" } }
      );
      return res.json({ success: true, donation: donationView(await Donation.findById(donation._id)), ...contextResponse });
    }
    if (resumeOrigin) {
      // Cashfree keeps the original return URL for the lifetime of an order.
      const returnUrl = order.order_meta?.return_url;
      if (order.order_status !== "ACTIVE" || !donation.paymentSessionId ||
          !URL.canParse(returnUrl) || new URL(returnUrl).origin !== resumeOrigin) {
        return res.status(409).json({
          success: false,
          message: "This checkout cannot be resumed. Reopen the chat to check payment status or try again after the order expires.",
        });
      }
      return res.json({
        success: true,
        paymentSessionId: donation.paymentSessionId,
        orderId: donation.cashfreeOrderId,
        donation: donationView(donation),
      });
    }
    return res.json({ success: true, donation: donationView(donation), ...contextResponse });
  } catch (error) {
    return cashfreeErrorResponse(res, error);
  }
};

const cashfreePaymentWebhook = async (req, res) => {
  const timestamp = req.get("x-webhook-timestamp");
  const signature = req.get("x-webhook-signature");
  const secret = String(process.env.CASHFREE_SECRET_KEY || "").trim();
  const rawBody = req.body;
  if (!secret) return res.status(503).json({ success: false, message: "Cashfree webhook verification is not configured." });
  if (typeof timestamp !== "string" || !/^\d{1,20}$/.test(timestamp) ||
      typeof signature !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(signature) ||
      !Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ success: false, message: "Invalid Cashfree webhook." });
  }

  const expected = createHmac("sha256", secret).update(timestamp).update(rawBody).digest();
  const provided = Buffer.from(signature, "base64");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return res.status(401).json({ success: false, message: "Invalid Cashfree webhook signature." });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({ success: false, message: "Invalid Cashfree webhook payload." });
  }
  if (event.type !== "PAYMENT_SUCCESS_WEBHOOK") return res.json({ success: true, received: true });

  const orderDetails = event.data?.order;
  const paymentDetails = event.data?.payment;
  const orderId = orderDetails?.order_id;
  if (typeof orderId !== "string" || !/^lr_[a-f0-9]{32}$/.test(orderId) ||
      paymentDetails?.payment_status !== "SUCCESS") {
    return res.status(400).json({ success: false, message: "Invalid payment webhook event." });
  }

  try {
    const donation = await Donation.findOne({ cashfreeOrderId: orderId });
    if (!donation || donation.status === "paid" || donation.status !== "pending") {
      return res.json({ success: true, received: true });
    }
    if (Number(orderDetails.order_amount) !== donation.amount || orderDetails.order_currency !== "INR") {
      console.error("Cashfree webhook order did not match its stored donation.");
      return res.json({ success: true, received: true });
    }

    const verifiedOrder = await getCashfreeOrder(orderId);
    if (verifiedOrder.order_id !== orderId || Number(verifiedOrder.order_amount) !== donation.amount ||
        verifiedOrder.order_currency !== "INR" || verifiedOrder.order_status !== "PAID") {
      return res.status(502).json({ success: false, message: "Cashfree has not confirmed this payment yet." });
    }

    const paidDonation = await Donation.findOneAndUpdate(
      { _id: donation._id, cashfreeOrderId: orderId, status: "pending" },
      { $set: { status: "paid", paidAt: new Date() } },
      { returnDocument: "after" }
    );
    if (paidDonation) {
      await notifyUser({
        recipient: donation.donor,
        actor: donation.donor,
        property: donation.property,
        type: "donation_received",
        text: `Your ₹${donation.amount.toLocaleString("en-IN")} LetsRento donation was received.`,
      });
    }
    return res.json({ success: true, received: true });
  } catch (error) {
    return cashfreeErrorResponse(res, error);
  }
};

module.exports = { getDonationStatus, createDonationOrder, verifyDonationOrder, cashfreePaymentWebhook };
