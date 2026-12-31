const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const rateLimit = require("../middleware/rateLimit.middleware");
const {
  savePreferences,
  getPreferences,
  patchDestination,
  deleteDestination,
  locationAnalysis,
  recommendations,
  compareProperties,
  placeSearch,
  resolvePlace,
  naturalLanguageSearch,
} = require("../controllers/location.controller");

const locationRateLimit = rateLimit({ windowMs: 60000, limit: 60, keyPrefix: "location" });

// Attach auth + rate limit per route so unmatched /api/* paths fall through cleanly to 404.
router.post("/location-preferences", authenticate, locationRateLimit, savePreferences);
router.get("/location-preferences", authenticate, locationRateLimit, getPreferences);
router.get("/location/places/autocomplete", authenticate, locationRateLimit, placeSearch);
router.get("/location/places/resolve", authenticate, locationRateLimit, resolvePlace);
router.patch("/location-preferences/:id", authenticate, locationRateLimit, patchDestination);
router.delete("/location-preferences/:id", authenticate, locationRateLimit, deleteDestination);
router.post("/properties/:id/location-analysis", authenticate, locationRateLimit, locationAnalysis);
router.post("/recommendations/location-match", authenticate, locationRateLimit, recommendations);
router.post("/recommendations/compare", authenticate, locationRateLimit, compareProperties);
router.post("/search/natural-language", authenticate, locationRateLimit, naturalLanguageSearch);

module.exports = router;
