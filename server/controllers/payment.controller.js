const { createHmac, randomUUID, timingSafeEqual } = require("crypto");
const mongoose = require("mongoose");
const Deal = require("../models/Deal");
const Donation = require("../models/Donation");
const Property = require("../models/Property");
const User = require("../models/User");
const notifyUser = require("../services/notification.service");
const { publishUpdate } = require("../services/live.service");
const {
  CashfreeConfigurationError,
  CashfreeUnavailableError,
  createCashfreeOrder,
  getCashfreeOrder,
} = require("../services/cashfree.service");

const MIN_DONATION_AMOUNT = 1;
const MAX_DONATION_AMOUNT = 100000;

const parseDonationAmount = (raw) => {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < MIN_DONATION_AMOUNT || value > MAX_DONATION_AMOUNT) {
    return null;
  }
  return value;
};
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

const UPI_ID_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
const UTR_REGEX = /^[A-Z0-9]{10,22}$/;

const getUpiConfig = () => {
  const upiId = String(process.env.UPI_ID || "").trim();
  const payeeName = String(process.env.UPI_PAYEE_NAME || "LetsRento").trim().slice(0, 60) || "LetsRento";
  return {
    configured: UPI_ID_REGEX.test(upiId),
    upiId: UPI_ID_REGEX.test(upiId) ? upiId : "",
    payeeName,
  };
};

const isCashfreeConfigured = () => Boolean(
  String(process.env.CASHFREE_APP_ID || "").trim()
  && String(process.env.CASHFREE_SECRET_KEY || "").trim()
);

const buildUpiUri = ({ upiId, payeeName, amount, reference, note }) => {
  const query = [
    `pa=${encodeURIComponent(upiId)}`,
    `pn=${encodeURIComponent(payeeName)}`,
    `am=${Number(amount).toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(note)}`,
    `tr=${encodeURIComponent(reference)}`,
  ].join("&");
  return `upi://pay?${query}`;
};

const donationView = (donation) => ({
  amount: donation.amount,
  status: donation.status,
  paymentMethod: donation.paymentMethod || "cashfree",
  upiReference: donation.upiReference || null,
  utr: donation.utr || null,
  utrSubmittedAt: donation.utrSubmittedAt || null,
  rejectionReason: donation.rejectionReason || null,
  paidAt: donation.paidAt || null,
  verifiedAt: donation.verifiedAt || null,
});

const buildUpiPayload = (donation, upiConfig) => {
  if (!upiConfig.configured || !donation?.upiReference) return null;
  const note = `LetsRento donation ${donation.upiReference}`;
  return {
    upiId: upiConfig.upiId,
    payeeName: upiConfig.payeeName,
    amount: donation.amount,
    reference: donation.upiReference,
    note,
    upiUri: buildUpiUri({
      upiId: upiConfig.upiId,
      payeeName: upiConfig.payeeName,
      amount: donation.amount,
      reference: donation.upiReference,
      note,
    }),
  };
};

const requireAdmin = async (userId) => {
  const user = await User.findById(userId).select("role").lean();
  return user?.role === "admin";
};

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
    const upiConfig = getUpiConfig();
    const methods = {
      upiConfigured: upiConfig.configured,
      cashfreeConfigured: isCashfreeConfigured(),
    };
    // A mobile browser may never have made it back from the Cashfree payment page.
    if (donation && (donation.paymentMethod || "cashfree") === "cashfree" && donation.status === "pending") {
      return verifyStoredDonation(donation, res);
    }
    const upi = donation?.paymentMethod === "upi" && ["pending", "rejected"].includes(donation.status)
      ? buildUpiPayload(donation, upiConfig)
      : null;
    return res.json({
      success: true,
      donation: donation ? donationView(donation) : null,
      ...(upi ? { upi } : {}),
      ...methods,
    });
  } catch (error) {
    console.error("Donation status lookup failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load donation status." });
  }
};

const createDonationOrder = async (req, res) => {
  const amount = parseDonationAmount(req.body.amount);
  if (amount === null) {
    return res.status(400).json({
      success: false,
      message: `Enter a whole rupee amount between ₹${MIN_DONATION_AMOUNT} and ₹${MAX_DONATION_AMOUNT.toLocaleString("en-IN")}.`,
    });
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
    if (existing?.status === "pending_verification") {
      return res.status(409).json({ success: false, message: "Your UPI payment reference is awaiting verification." });
    }
    const returnOrigin = getDonationReturnOrigin();
    if (existing?.status === "pending" && (existing.paymentMethod || "cashfree") === "cashfree") {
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
          $set: { status: "creating", cashfreeOrderId, paymentMethod: "cashfree", amount, property: context.property._id },
          $unset: { paymentSessionId: "", paidAt: "", upiReference: "", utr: "", utrSubmittedAt: "", verifiedAt: "", verifiedBy: "", rejectionReason: "" },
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
          paymentMethod: "cashfree",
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

const createUpiDonation = async (req, res) => {
  const amount = parseDonationAmount(req.body.amount);
  if (amount === null) {
    return res.status(400).json({
      success: false,
      message: `Enter a whole rupee amount between ₹${MIN_DONATION_AMOUNT} and ₹${MAX_DONATION_AMOUNT.toLocaleString("en-IN")}.`,
    });
  }
  const upiConfig = getUpiConfig();
  if (!upiConfig.configured) {
    return res.status(503).json({
      success: false,
      message: "Direct UPI is not configured yet. Set a valid UPI_ID in server/.env.",
    });
  }

  try {
    const context = await loadConfirmedDeal(req.params.dealId, req.auth.userId);
    if (context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });

    const existing = await Donation.findOne({ deal: context.deal._id, donor: req.auth.userId });
    if (existing?.status === "paid") {
      return res.status(409).json({ success: false, message: "Your donation for this deal has already been received." });
    }
    if (existing?.status === "pending_verification") {
      return res.status(409).json({
        success: false,
        message: "Your UPI UTR is already submitted and awaiting verification.",
        donation: donationView(existing),
      });
    }

    const upiReference = `LR${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
    const orderId = `upi_${randomUUID().replace(/-/g, "")}`;
    let donation;
    if (existing) {
      donation = await Donation.findOneAndUpdate(
        { _id: existing._id, status: { $in: ["creating", "pending", "failed", "rejected"] } },
        {
          $set: {
            paymentMethod: "upi",
            cashfreeOrderId: orderId,
            upiReference,
            amount,
            property: context.property._id,
            status: "pending",
          },
          $unset: { paymentSessionId: "", utr: "", utrSubmittedAt: "", paidAt: "", verifiedAt: "", verifiedBy: "", rejectionReason: "" },
        },
        { returnDocument: "after", runValidators: true }
      );
      if (!donation) {
        return res.status(409).json({ success: false, message: "Your donation status just changed. Refresh and try again." });
      }
    } else {
      try {
        donation = await Donation.create({
          deal: context.deal._id,
          property: context.property._id,
          donor: req.auth.userId,
          paymentMethod: "upi",
          cashfreeOrderId: orderId,
          upiReference,
          amount,
          status: "pending",
        });
      } catch (error) {
        if (error.code === 11000) {
          return res.status(409).json({ success: false, message: "A donation for this deal already exists. Refresh and try again." });
        }
        throw error;
      }
    }

    return res.json({
      success: true,
      donation: donationView(donation),
      upi: buildUpiPayload(donation, upiConfig),
    });
  } catch (error) {
    console.error("UPI donation creation failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not prepare the UPI payment QR." });
  }
};

const submitUpiUtr = async (req, res) => {
  const normalizedUtr = String(req.body.utr || "").replace(/\s+/g, "").toUpperCase();
  if (!UTR_REGEX.test(normalizedUtr)) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid 12-digit UPI UTR / transaction reference number (10–22 letters or digits).",
    });
  }

  try {
    const context = await loadConfirmedDeal(req.params.dealId, req.auth.userId);
    if (context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });

    const donation = await Donation.findOne({ deal: context.deal._id, donor: req.auth.userId });
    if (!donation || donation.paymentMethod !== "upi") {
      return res.status(404).json({ success: false, message: "Start a UPI donation first to generate your QR code." });
    }
    if (donation.status === "paid") {
      return res.status(409).json({ success: false, message: "Your donation has already been verified." });
    }
    if (donation.status === "pending_verification") {
      return res.status(409).json({
        success: false,
        message: "A UTR has already been submitted and is awaiting admin verification.",
        donation: donationView(donation),
      });
    }

    const duplicate = await Donation.findOne({ utr: normalizedUtr, _id: { $ne: donation._id } }).select("_id").lean();
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "This UTR / transaction reference has already been submitted for another payment.",
      });
    }

    let updated;
    try {
      updated = await Donation.findOneAndUpdate(
        { _id: donation._id, status: { $in: ["pending", "rejected"] } },
        {
          $set: {
            utr: normalizedUtr,
            utrSubmittedAt: new Date(),
            status: "pending_verification",
          },
          $unset: { rejectionReason: "", verifiedAt: "", verifiedBy: "" },
        },
        { returnDocument: "after", runValidators: true }
      );
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: "This UTR / transaction reference has already been submitted.",
        });
      }
      throw error;
    }
    if (!updated) {
      return res.status(409).json({ success: false, message: "Could not submit UTR right now. Refresh and try again." });
    }

    await notifyUser({
      recipient: donation.donor,
      actor: donation.donor,
      property: donation.property,
      type: "donation_received",
      text: `Your ₹${donation.amount.toLocaleString("en-IN")} UPI reference (${normalizedUtr}) was submitted and is awaiting verification.`,
    });

    // Alert admins (non-blocking) so they can verify the UTR promptly.
    try {
      const admins = await User.find({ role: "admin" }).select("_id").lean();
      await Promise.allSettled(admins.map(async (admin) => {
        await notifyUser({
          recipient: admin._id,
          actor: donation.donor,
          property: donation.property,
          type: "donation_received",
          text: `New UPI verification pending: ₹${donation.amount.toLocaleString("en-IN")} (UTR ${normalizedUtr}).`,
        });
        publishUpdate(admin._id, "donation");
      }));
    } catch {
      // Admin notification failure must not block the donor's UTR submission.
    }

    return res.json({
      success: true,
      message: "UTR submitted! We will mark your donation as received once verified against our bank statement.",
      donation: donationView(updated),
    });
  } catch (error) {
    console.error("UPI UTR submission failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not submit your UTR right now." });
  }
};

const listAdminDonations = async (req, res) => {
  try {
    if (!(await requireAdmin(req.auth.userId))) {
      return res.status(403).json({ success: false, message: "Admin access is required." });
    }
    const allowedStatuses = new Set(["pending_verification", "paid", "rejected", "pending", "all"]);
    const requested = String(req.query.status || "pending_verification");
    const statusFilter = allowedStatuses.has(requested) ? requested : "pending_verification";
    const query = statusFilter === "all" ? {} : { status: statusFilter };

    const donations = await Donation.find(query)
      .sort({ utrSubmittedAt: -1, updatedAt: -1 })
      .limit(100)
      .populate("donor", "firstName lastName email phone mobile")
      .populate("property", "title city locality")
      .lean();

    return res.json({
      success: true,
      upiConfigured: getUpiConfig().configured,
      donations: donations.map((d) => ({
        _id: d._id,
        deal: d.deal,
        property: d.property ? { _id: d.property._id, title: d.property.title, city: d.property.city, locality: d.property.locality } : null,
        donor: d.donor ? {
          _id: d.donor._id,
          name: [d.donor.firstName, d.donor.lastName].filter(Boolean).join(" ").trim() || "User",
          email: d.donor.email || "",
          phone: d.donor.mobile || d.donor.phone || "",
        } : null,
        paymentMethod: d.paymentMethod || "cashfree",
        amount: d.amount,
        status: d.status,
        upiReference: d.upiReference || null,
        utr: d.utr || null,
        utrSubmittedAt: d.utrSubmittedAt || null,
        rejectionReason: d.rejectionReason || null,
        paidAt: d.paidAt || null,
        verifiedAt: d.verifiedAt || null,
        createdAt: d.createdAt,
      })),
    });
  } catch (error) {
    console.error("Admin donation list failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load donations." });
  }
};

const verifyAdminUpiDonation = async (req, res) => {
  try {
    if (!(await requireAdmin(req.auth.userId))) {
      return res.status(403).json({ success: false, message: "Admin access is required." });
    }
    const { donationId } = req.params;
    if (!mongoose.isValidObjectId(donationId)) {
      return res.status(400).json({ success: false, message: "Invalid donation ID." });
    }
    const action = String(req.body.action || "").trim();
    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({ success: false, message: "Action must be 'approve' or 'reject'." });
    }
    const reason = String(req.body.reason || "").trim().slice(0, 300);

    const now = new Date();
    const update = action === "approve"
      ? {
        $set: { status: "paid", paidAt: now, verifiedAt: now, verifiedBy: req.auth.userId },
        $unset: { rejectionReason: "" },
      }
      : {
        $set: {
          status: "rejected",
          verifiedAt: now,
          verifiedBy: req.auth.userId,
          rejectionReason: reason || "Payment could not be matched with our bank statement.",
        },
      };

    const updated = await Donation.findOneAndUpdate(
      { _id: donationId, paymentMethod: "upi", status: "pending_verification" },
      update,
      { returnDocument: "after", runValidators: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "No pending UPI donation found with this ID." });
    }

    await notifyUser({
      recipient: updated.donor,
      actor: req.auth.userId,
      property: updated.property,
      type: "donation_received",
      text: action === "approve"
        ? `Your ₹${updated.amount.toLocaleString("en-IN")} UPI donation (UTR ${updated.utr}) was verified. Thank you!`
        : `Your ₹${updated.amount.toLocaleString("en-IN")} UPI submission (UTR ${updated.utr}) could not be verified. ${updated.rejectionReason}`,
    });
    publishUpdate(updated.donor, "donation");

    return res.json({
      success: true,
      message: action === "approve" ? "UPI donation approved and marked paid." : "UPI submission rejected.",
      donation: donationView(updated),
    });
  } catch (error) {
    console.error("Admin UPI verification failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not update donation verification status." });
  }
};

module.exports = {
  getDonationStatus,
  createDonationOrder,
  verifyDonationOrder,
  cashfreePaymentWebhook,
  createUpiDonation,
  submitUpiUtr,
  listAdminDonations,
  verifyAdminUpiDonation,
  buildUpiUri,
  getUpiConfig,
};
