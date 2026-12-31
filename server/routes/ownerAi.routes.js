const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const rateLimit = require("../middleware/rateLimit.middleware");
const { getOwnerInsights, askOwnerAi } = require("../controllers/ownerAi.controller");

router.use(authenticate);
router.use(rateLimit({ windowMs: 60000, limit: 40, keyPrefix: "owner-ai" }));
router.get("/ai-insights", getOwnerInsights);
router.post("/ai-insights/ask", askOwnerAi);

module.exports = router;
