const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const {
  getDonationStatus,
  createDonationOrder,
  verifyDonationOrder,
  createUpiDonation,
  submitUpiUtr,
  listAdminDonations,
  verifyAdminUpiDonation,
} = require("../controllers/payment.controller");

router.use(authenticate);
router.get("/deals/:dealId/donation", getDonationStatus);
router.post("/deals/:dealId/donation", createDonationOrder);
router.post("/deals/:dealId/donation/upi", createUpiDonation);
router.post("/deals/:dealId/donation/upi/utr", submitUpiUtr);
router.post("/donations/:orderId/verify", verifyDonationOrder);

// Admin manual verification routes (role checked strictly from DB inside controller).
router.get("/admin/donations", listAdminDonations);
router.post("/admin/donations/:donationId/verify", verifyAdminUpiDonation);

module.exports = router;
