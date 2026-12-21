const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const {
  getDonationStatus,
  createDonationOrder,
  verifyDonationOrder,
} = require("../controllers/payment.controller");

router.use(authenticate);
router.get("/deals/:dealId/donation", getDonationStatus);
router.post("/deals/:dealId/donation", createDonationOrder);
router.post("/donations/:orderId/verify", verifyDonationOrder);

module.exports = router;
