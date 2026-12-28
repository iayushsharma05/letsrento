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

router.use(authenticate);
router.use(rateLimit({ windowMs: 60000, limit: 60, keyPrefix: "location" }));
router.post("/location-preferences", savePreferences);
router.get("/location-preferences", getPreferences);
router.get("/location/places/autocomplete", placeSearch);
router.get("/location/places/resolve", resolvePlace);
router.patch("/location-preferences/:id", patchDestination);
router.delete("/location-preferences/:id", deleteDestination);
router.post("/properties/:id/location-analysis", locationAnalysis);
router.post("/recommendations/location-match", recommendations);
router.post("/recommendations/compare", compareProperties);
router.post("/search/natural-language", naturalLanguageSearch);

module.exports = router;
