import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import {
  getLocationPreferences,
  saveLocationPreferences,
  searchLocationPlaces,
  resolveLocationPlace,
  getLocationRecommendations,
  naturalLanguageLocationSearch,
  analyzePropertyLocation,
} from "../services/locationApi";
import { BusyLabel } from "../components/LoadingStates";

const destinationTypes = [
  ["office", "Office / Workplace"],
  ["college", "College / University"],
  ["friend_pg", "Friend's PG"],
  ["gym", "Gym"],
  ["hospital", "Hospital"],
  ["temple", "Temple / Religious place"],
  ["grocery", "Grocery store"],
  ["railway", "Railway station"],
  ["metro", "Metro station"],
  ["bus", "Bus stop"],
  ["restaurant", "Restaurant"],
  ["tea", "Tea stall"],
  ["pharmacy", "Pharmacy"],
  ["custom", "Custom location"],
];

const SHARING_OPTIONS = [
  ["single", "Single"],
  ["double", "Double"],
  ["triple", "Triple"],
  ["quadruple", "Four sharing"],
];

const AMENITY_OPTIONS = [
  "Food available",
  "Wi-Fi",
  "Air conditioning",
  "Washing machine",
  "Gym",
  "24/7 security",
  "Parking",
  "Power backup",
];

const CATEGORY_ICONS = {
  grocery: "bi-basket2",
  pharmacy: "bi-capsule",
  temple: "bi-flower1",
  tea: "bi-cup-hot",
  restaurant: "bi-shop",
  hospital: "bi-hospital",
  bus: "bi-bus-front",
  metro: "bi-train-front",
  railway: "bi-train-lightrail-front",
};

const EXAMPLE_QUERIES = [
  "Find a PG under ₹8000 near Chanakya University with a pharmacy, grocery store and temple nearby.",
  "PG under ₹7500 with Wi-Fi, food and bus stop nearby",
  "Single or double sharing PG under ₹9000 near Manyata Tech Park within 25 min by bike",
];

const emptyDestination = {
  type: "college",
  placeName: "",
  placeId: "",
  location: null,
  frequency: "daily",
  travelMode: "bike",
  maxTravelTimeMinutes: 30,
  importance: "preferred",
};

const formatMode = (mode) => ({
  walking: "Walking",
  bike: "Bike",
  car: "Car",
  public_transport: "Public transport",
})[mode] || mode;

const extractApiError = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

export default function LocationIntelligence() {
  const [naturalQuery, setNaturalQuery] = useState("");
  const [destinations, setDestinations] = useState([]);
  const [draft, setDraft] = useState(emptyDestination);
  const [placeQuery, setPlaceQuery] = useState("");
  const [placeResults, setPlaceResults] = useState([]);
  const [placeSearching, setPlaceSearching] = useState(false);
  const [placeError, setPlaceError] = useState("");
  const [placeNoResults, setPlaceNoResults] = useState(false);
  const [resolvedDraftPlace, setResolvedDraftPlace] = useState(null);
  const skipNextSearchRef = useRef(false);
  const searchRequestIdRef = useRef(0);

  const [budget, setBudget] = useState("");
  const [costPerJourney, setCostPerJourney] = useState("");
  const [workingDays, setWorkingDays] = useState("26");
  const [desiredSharingTypes, setDesiredSharingTypes] = useState([]);
  const [requiredAmenities, setRequiredAmenities] = useState([]);
  const [showOptionalFilters, setShowOptionalFilters] = useState(false);

  const [results, setResults] = useState([]);
  const [resultMode, setResultMode] = useState(""); // "nlp" | "preferences"
  const [hasSearched, setHasSearched] = useState(false);
  const [parsedMeta, setParsedMeta] = useState(null);
  const [ambiguousPlaces, setAmbiguousPlaces] = useState([]);
  const [priorityWeights, setPriorityWeights] = useState(null);
  const [apiWarning, setApiWarning] = useState("");

  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [expandedAnalysis, setExpandedAnalysis] = useState({});
  const [analysisLoading, setAnalysisLoading] = useState({});
  const [analysisErrors, setAnalysisErrors] = useState({});

  useEffect(() => {
    getLocationPreferences()
      .then(({ preferences }) => {
        if (!preferences) return;
        setDestinations(preferences.destinations || []);
        setBudget(preferences.budget ? String(preferences.budget) : "");
        setCostPerJourney(preferences.costPerJourney != null && preferences.costPerJourney !== "" ? String(preferences.costPerJourney) : "");
        setWorkingDays(preferences.workingDaysPerMonth ? String(preferences.workingDaysPerMonth) : "26");
        setDesiredSharingTypes(preferences.desiredSharingTypes || []);
        setRequiredAmenities(preferences.requiredAmenities || []);
      })
      .catch(() => {});
  }, []);

  // Automatic 400ms debounced Google Places search (no separate search button).
  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return undefined;
    }

    const query = placeQuery.trim();
    if (!query || query.length < 2) {
      setPlaceResults([]);
      setPlaceError("");
      setPlaceNoResults(false);
      setPlaceSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    const requestId = ++searchRequestIdRef.current;

    const timer = setTimeout(async () => {
      setPlaceSearching(true);
      setPlaceError("");
      setPlaceNoResults(false);
      try {
        const { places = [] } = await searchLocationPlaces(query, controller.signal);
        if (requestId !== searchRequestIdRef.current) return;

        if (places.length === 0) {
          setPlaceResults([]);
          setPlaceNoResults(true);
          return;
        }

        const targetLower = query.toLowerCase();
        const exactMatches = places.filter(
          (candidate) => (candidate.mainText || candidate.name || "").trim().toLowerCase() === targetLower
        );
        const autoCandidate = places.length === 1 ? places[0] : (exactMatches.length === 1 ? exactMatches[0] : null);

        if (autoCandidate) {
          const response = await resolveLocationPlace(autoCandidate.placeId, controller.signal);
          if (requestId !== searchRequestIdRef.current) return;
          const resolved = response.place;
          setDraft((current) => ({
            ...current,
            placeName: resolved.name,
            placeId: resolved.placeId,
            location: { type: "Point", coordinates: resolved.location },
          }));
          setResolvedDraftPlace(resolved);
          setPlaceResults([]);
        } else {
          setPlaceResults(places);
        }
      } catch (err) {
        if (err?.code === "ERR_CANCELED" || err?.name === "CanceledError" || err?.name === "AbortError") return;
        if (requestId !== searchRequestIdRef.current) return;
        setPlaceResults([]);
        setPlaceError(extractApiError(err, "Google Places search failed. Check your server API key and connection."));
      } finally {
        if (requestId === searchRequestIdRef.current) {
          setPlaceSearching(false);
        }
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [placeQuery]);

  const handlePlaceInputChange = (value) => {
    setPlaceQuery(value);
    setPlaceError("");
    setPlaceNoResults(false);
    // Clear stale confirmed coordinates whenever the user modifies the place text.
    if (resolvedDraftPlace || draft.location) {
      setResolvedDraftPlace(null);
      setDraft((current) => ({ ...current, placeName: "", placeId: "", location: null }));
    }
  };

  const choosePlace = async (place) => {
    try {
      setPlaceSearching(true);
      setPlaceError("");
      const response = await resolveLocationPlace(place.placeId);
      const resolved = response.place;
      skipNextSearchRef.current = true;
      setPlaceQuery(resolved.name);
      setPlaceResults([]);
      setPlaceNoResults(false);
      setResolvedDraftPlace(resolved);
      setDraft((current) => ({
        ...current,
        placeName: resolved.name,
        placeId: resolved.placeId,
        location: { type: "Point", coordinates: resolved.location },
      }));
    } catch (err) {
      const msg = extractApiError(err, "Could not resolve this place.");
      setPlaceError(msg);
      toast.error(msg);
    } finally {
      setPlaceSearching(false);
    }
  };

  const addDestination = () => {
    if (!draft.placeName || !draft.location) {
      return toast.error("Enter a place name and wait for it to resolve or select a suggestion.");
    }
    setDestinations((current) => [...current, { ...draft, _id: `local-${Date.now()}` }]);
    skipNextSearchRef.current = true;
    setDraft(emptyDestination);
    setPlaceQuery("");
    setPlaceResults([]);
    setResolvedDraftPlace(null);
    setPlaceError("");
    setPlaceNoResults(false);
    toast.success("Destination added.");
  };

  const buildPreferencesPayload = () => ({
    consentSavedLocations: true,
    destinations: destinations.map(({ _id, ...destination }) => destination),
    budget: budget === "" ? null : Number(budget),
    costPerJourney: costPerJourney === "" ? null : Number(costPerJourney),
    workingDaysPerMonth: Number(workingDays) || 26,
    desiredPropertyTypes: ["PG"],
    desiredSharingTypes,
    requiredAmenities,
    preferredAmenities: [],
  });

  const save = async () => {
    try {
      setSaving(true);
      setError("");
      const saved = await saveLocationPreferences(buildPreferencesPayload());
      setDestinations(saved.preferences?.destinations || []);
      toast.success("Preferences saved.");
    } catch (err) {
      setError(extractApiError(err, "Could not save location preferences."));
    } finally {
      setSaving(false);
    }
  };

  const analyse = async () => {
    try {
      setLoading(true);
      setError("");
      setApiWarning("");
      setAmbiguousPlaces([]);
      setParsedMeta(null);
      await saveLocationPreferences(buildPreferencesPayload());
      const response = await getLocationRecommendations({ radiusKm: 35 });
      setResults(response.recommendations || []);
      setPriorityWeights(response.priorityWeights || null);
      setApiWarning(response.googleApiWarning || "");
      setResultMode("preferences");
      setHasSearched(true);
    } catch (err) {
      setError(extractApiError(err, "Could not calculate recommendations."));
      setResults([]);
      setHasSearched(true);
    } finally {
      setLoading(false);
    }
  };

  const runNaturalSearch = async (queryText, selectedPlaceId = "") => {
    const trimmed = String(queryText || "").trim();
    if (!trimmed) {
      setError("Describe what kind of PG you are looking for.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      setApiWarning("");
      const response = await naturalLanguageLocationSearch(trimmed, selectedPlaceId);
      setResults(response.results || []);
      setAmbiguousPlaces(response.ambiguousPlaces || []);
      setPriorityWeights(response.priorityWeights || null);
      setParsedMeta({
        parserMode: response.parserMode,
        aiConfigured: response.aiConfigured,
        aiFallbackReason: response.aiFallbackReason,
        filters: response.validatedFilters,
        resolvedPlace: response.resolvedPlace,
        outsidePreferredRadius: response.outsidePreferredRadius,
      });
      setApiWarning(response.googlePlacesError || "");
      setResultMode("nlp");
      setHasSearched(true);
    } catch (err) {
      setError(extractApiError(err, "Natural-language search failed."));
      setResults([]);
      setHasSearched(true);
    } finally {
      setLoading(false);
    }
  };

  const handleNaturalSubmit = (event) => {
    event.preventDefault();
    runNaturalSearch(naturalQuery);
  };

  const toggleNearbyDetails = async (propertyId) => {
    if (expandedAnalysis[propertyId]) {
      setExpandedAnalysis((current) => {
        const next = { ...current };
        delete next[propertyId];
        return next;
      });
      return;
    }
    try {
      setAnalysisLoading((current) => ({ ...current, [propertyId]: true }));
      setAnalysisErrors((current) => ({ ...current, [propertyId]: "" }));
      const data = await analyzePropertyLocation(propertyId, 2500);
      setExpandedAnalysis((current) => ({ ...current, [propertyId]: data }));
    } catch (err) {
      setAnalysisErrors((current) => ({
        ...current,
        [propertyId]: extractApiError(err, "Could not load detailed nearby places."),
      }));
    } finally {
      setAnalysisLoading((current) => ({ ...current, [propertyId]: false }));
    }
  };

  const priorityEntries = priorityWeights
    ? [
      ["Commute", priorityWeights.commute],
      ["Budget", priorityWeights.rent],
      ["Nearby places", priorityWeights.nearbyFacilities],
      ["Amenities", priorityWeights.amenities],
    ].filter(([, value]) => Number(value) > 0)
    : [];

  return (
    <main className="dashboard-page">
      <div className="container py-4 py-lg-5 location-intelligence-page">
        <header className="location-header">
          <p className="eyebrow">AI location intelligence</p>
          <h1>Find your best PG</h1>
          <p className="location-lead">
            Describe your budget, destination and nearby essentials. Matching uses verified MongoDB listings, Google Places (New) and Google Routes data—never fabricated locations or travel times.
          </p>
        </header>

        <form className="location-natural-search" onSubmit={handleNaturalSubmit}>
          <div className="location-section-top">
            <h2>Search in your own words</h2>
            <span className="location-chip location-chip--subtle">
              <i className="bi bi-stars" /> Priorities set automatically
            </span>
          </div>
          <label htmlFor="nlp-pg-query">
            Describe your ideal PG
            <textarea
              id="nlp-pg-query"
              value={naturalQuery}
              onChange={(event) => setNaturalQuery(event.target.value)}
              placeholder="Find a PG under ₹8000 near Chanakya University with a pharmacy, grocery store and temple nearby."
            />
          </label>
          <div className="location-examples" aria-label="Example searches">
            {EXAMPLE_QUERIES.map((example) => (
              <button
                type="button"
                key={example}
                className="location-example-btn"
                onClick={() => setNaturalQuery(example)}
              >
                {example}
              </button>
            ))}
          </div>
          <div className="location-actions">
            <button className="btn btn-primary" type="submit" disabled={loading}>
              <BusyLabel busy={loading} label="Searching…">
                <i className="bi bi-stars me-1" /> Find my best PG
              </BusyLabel>
            </button>
            <button
              className="btn btn-outline-primary"
              type="button"
              onClick={() => setShowOptionalFilters((current) => !current)}
            >
              <i className={`bi ${showOptionalFilters ? "bi-chevron-up" : "bi-sliders"} me-1`} />
              {showOptionalFilters ? "Hide optional filters" : "Budget, sharing & destinations"}
            </button>
          </div>
        </form>

        {ambiguousPlaces.length > 0 && (
          <section className="location-inline-suggestions" aria-label="Choose a matching location">
            <p className="mb-2">
              <i className="bi bi-geo-alt-fill me-1" />
              Multiple places matched. Select the exact location:
            </p>
            <div className="location-suggestion-list">
              {ambiguousPlaces.map((place) => (
                <button
                  type="button"
                  key={place.placeId}
                  onClick={() => runNaturalSearch(naturalQuery, place.placeId)}
                  disabled={loading}
                >
                  <strong>{place.mainText || place.name}</strong>
                  {place.secondaryText && <small>{place.secondaryText}</small>}
                </button>
              ))}
            </div>
          </section>
        )}

        {parsedMeta?.filters && (
          <section className="location-parsed-bar" aria-label="Understood search criteria">
            <div className="location-parsed-chips">
              <span className="location-chip location-chip--mode">
                <i className={`bi ${parsedMeta.parserMode === "ai" ? "bi-cpu" : "bi-braces"}`} />
                {parsedMeta.parserMode === "ai" ? "AI parser" : "Rule-based parser"}
              </span>
              {parsedMeta.filters.effectiveBudget && (
                <span className="location-chip">Budget ≤ ₹{Number(parsedMeta.filters.effectiveBudget).toLocaleString("en-IN")}</span>
              )}
              {parsedMeta.resolvedPlace && (
                <span className="location-chip">
                  <i className="bi bi-geo-alt-fill" /> {parsedMeta.resolvedPlace.name}
                </span>
              )}
              {parsedMeta.filters.effectiveSharing?.length > 0 && (
                <span className="location-chip">Sharing: {parsedMeta.filters.effectiveSharing.join(", ")}</span>
              )}
              {parsedMeta.filters.nearbyFacilities?.length > 0 && (
                <span className="location-chip">Nearby: {parsedMeta.filters.nearbyFacilities.join(", ")}</span>
              )}
              {parsedMeta.filters.effectiveAmenities?.length > 0 && (
                <span className="location-chip">Amenities: {parsedMeta.filters.effectiveAmenities.join(", ")}</span>
              )}
              {parsedMeta.filters.maxTravelTimeMinutes && (
                <span className="location-chip">
                  Max {parsedMeta.filters.maxTravelTimeMinutes} min ({formatMode(parsedMeta.filters.travelMode)})
                </span>
              )}
            </div>
            {parsedMeta.aiFallbackReason && (
              <p className="location-note mt-2 mb-0"><i className="bi bi-info-circle me-1" />{parsedMeta.aiFallbackReason}</p>
            )}
            {parsedMeta.outsidePreferredRadius && (
              <p className="location-note mt-2 mb-0">
                <i className="bi bi-info-circle me-1" />No available PGs were within 35 km of that location; showing closest available listings instead.
              </p>
            )}
          </section>
        )}

        {showOptionalFilters && (
          <section className="location-preferences-panel" aria-label="Optional preferences and destinations">
            <h2>Optional filters &amp; destinations</h2>
            <p className="location-lead mb-3">
              Refine your budget, sharing type, amenities or add regular destinations. Matching weights adjust automatically based on what you fill in.
            </p>
            <div className="location-preferences-grid">
              <label>
                Monthly rent budget (₹)
                <input
                  type="number"
                  min="0"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                  placeholder="e.g. 8000"
                />
              </label>
              <label>
                Working days / month
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={workingDays}
                  onChange={(event) => setWorkingDays(event.target.value)}
                />
              </label>
              <label>
                Cost per one-way trip (₹)
                <input
                  type="number"
                  min="0"
                  value={costPerJourney}
                  onChange={(event) => setCostPerJourney(event.target.value)}
                  placeholder="Optional"
                />
              </label>

              <fieldset className="location-amenity-options">
                <legend>Sharing type</legend>
                {SHARING_OPTIONS.map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="checkbox"
                      checked={desiredSharingTypes.includes(value)}
                      onChange={(event) => setDesiredSharingTypes((current) => (
                        event.target.checked ? [...current, value] : current.filter((item) => item !== value)
                      ))}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>

              <fieldset className="location-amenity-options location-amenity-options--wide">
                <legend>Amenities</legend>
                {AMENITY_OPTIONS.map((amenity) => (
                  <label key={amenity}>
                    <input
                      type="checkbox"
                      checked={requiredAmenities.includes(amenity)}
                      onChange={(event) => setRequiredAmenities((current) => (
                        event.target.checked ? [...current, amenity] : current.filter((item) => item !== amenity)
                      ))}
                    />
                    {amenity}
                  </label>
                ))}
              </fieldset>
            </div>

            <hr className="my-4" />
            <h3 className="h6 mb-3">Optional destination</h3>
            <div className="location-preferences-grid">
              <label>
                Destination type
                <select
                  value={draft.type}
                  onChange={(event) => setDraft((current) => ({ ...current, type: event.target.value }))}
                >
                  {destinationTypes.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="location-place-field">
                Place name (auto-searches as you type)
                <div className="location-input-wrap">
                  <input
                    value={placeQuery}
                    onChange={(event) => handlePlaceInputChange(event.target.value)}
                    placeholder="Type a place, e.g. Chanakya University"
                    autoComplete="off"
                  />
                  {placeSearching && <span className="spinner-border spinner-border-sm location-input-spinner" aria-label="Searching Google Places" />}
                </div>
              </label>
              <label>
                Travel mode
                <select
                  value={draft.travelMode}
                  onChange={(event) => setDraft((current) => ({ ...current, travelMode: event.target.value }))}
                >
                  <option value="walking">Walking</option>
                  <option value="bike">Bike</option>
                  <option value="car">Car</option>
                  <option value="public_transport">Public transport</option>
                </select>
              </label>

              {placeError && (
                <div className="location-place-status location-place-status--error" role="alert">
                  <i className="bi bi-exclamation-triangle me-1" />{placeError}
                </div>
              )}
              {placeNoResults && !placeSearching && !placeError && (
                <div className="location-place-status">
                  <i className="bi bi-search me-1" />No matching places found. Try adding the city name (e.g. Bengaluru).
                </div>
              )}
              {resolvedDraftPlace && (
                <div className="location-place-status location-place-status--ok">
                  <i className="bi bi-check-circle-fill me-1" />
                  <strong>{resolvedDraftPlace.name}</strong>
                  {resolvedDraftPlace.formattedAddress && <span> — {resolvedDraftPlace.formattedAddress}</span>}
                  <small className="d-block">
                    Coordinates: {resolvedDraftPlace.location[1].toFixed(5)}, {resolvedDraftPlace.location[0].toFixed(5)}
                  </small>
                </div>
              )}
              {placeResults.length > 0 && (
                <div className="location-place-results" role="listbox" aria-label="Place suggestions">
                  <small className="location-note">Multiple matches found—select one:</small>
                  {placeResults.map((place) => (
                    <button type="button" key={place.placeId} onClick={() => choosePlace(place)}>
                      <strong>{place.mainText || place.name}</strong>
                      {place.secondaryText && <small>{place.secondaryText}</small>}
                    </button>
                  ))}
                </div>
              )}

              <label>
                Visit frequency
                <select
                  value={draft.frequency}
                  onChange={(event) => setDraft((current) => ({ ...current, frequency: event.target.value }))}
                >
                  <option value="daily">Daily</option>
                  <option value="every_2_3_days">Every 2–3 days</option>
                  <option value="weekly">Weekly</option>
                  <option value="occasionally">Occasionally</option>
                </select>
              </label>
              <label>
                Max travel time (min)
                <input
                  type="number"
                  min="1"
                  max="360"
                  value={draft.maxTravelTimeMinutes}
                  onChange={(event) => setDraft((current) => ({ ...current, maxTravelTimeMinutes: Number(event.target.value) }))}
                />
              </label>
              <label>
                Importance
                <select
                  value={draft.importance}
                  onChange={(event) => setDraft((current) => ({ ...current, importance: event.target.value }))}
                >
                  <option value="essential">Essential</option>
                  <option value="preferred">Preferred</option>
                  <option value="optional">Optional</option>
                </select>
              </label>
            </div>

            <div className="location-actions mt-3">
              <button type="button" className="btn btn-outline-primary" onClick={addDestination}>
                <i className="bi bi-plus-lg me-1" /> Add destination
              </button>
              <button type="button" className="btn btn-outline-primary" disabled={saving} onClick={save}>
                <BusyLabel busy={saving} label="Saving…">Save preferences</BusyLabel>
              </button>
              <button type="button" className="btn btn-primary" disabled={loading} onClick={analyse}>
                <BusyLabel busy={loading} label="Matching…">
                  <i className="bi bi-compass me-1" /> Get recommended PGs
                </BusyLabel>
              </button>
            </div>

            {destinations.length > 0 && (
              <div className="location-destination-list mt-3">
                <h3 className="h6 mb-2">Saved destinations</h3>
                {destinations.map((destination) => (
                  <div className="location-destination-card" key={destination._id || destination.placeId}>
                    <i className="bi bi-geo-alt-fill" />
                    <span>
                      <strong>{destination.placeName}</strong>
                      <small>
                        {destinationTypes.find(([value]) => value === destination.type)?.[1]} · {destination.frequency.replaceAll("_", " ")} · {formatMode(destination.travelMode)} · ≤ {destination.maxTravelTimeMinutes} min
                      </small>
                    </span>
                    <button
                      type="button"
                      className="btn btn-light btn-sm"
                      onClick={() => setDestinations((current) => current.filter((item) => item !== destination))}
                    >
                      <i className="bi bi-trash me-1" /> Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {apiWarning && (
          <div className="alert alert-warning mt-3" role="alert">
            <i className="bi bi-exclamation-triangle me-2" />
            {apiWarning}
          </div>
        )}

        {error && (
          <div className="alert alert-danger mt-3" role="alert">
            <i className="bi bi-x-circle me-2" />
            {error}
          </div>
        )}

        {loading && (
          <section className="location-recommendations" role="status" aria-live="polite">
            <div className="d-flex align-items-center gap-2 mb-3">
              <span className="spinner-border spinner-border-sm text-primary" aria-hidden="true" />
              <strong>Analyzing available PGs, routes &amp; nearby essentials…</strong>
            </div>
            <div className="ui-skeleton loading-skeleton-line loading-skeleton-line--wide mb-2" />
            <div className="ui-skeleton loading-skeleton-line mb-2" />
            <div className="ui-skeleton loading-skeleton-line" />
          </section>
        )}

        {!loading && hasSearched && !error && results.length === 0 && (
          <section className="location-recommendations location-empty-state">
            <i className="bi bi-house-slash location-empty-icon" aria-hidden="true" />
            <h2>No matching PGs found</h2>
            <p className="location-lead mb-3">
              {resultMode === "nlp"
                ? "Try raising your budget, removing a strict sharing/amenity requirement, or searching a broader area."
                : "No currently available PGs matched your saved filters. Try relaxing budget or travel time limits."}
            </p>
            <button
              type="button"
              className="btn btn-outline-primary"
              onClick={() => setShowOptionalFilters(true)}
            >
              Adjust filters
            </button>
          </section>
        )}

        {!loading && results.length > 0 && (
          <section className="location-recommendations" aria-label="Recommended PGs">
            <div className="location-section-top">
              <div>
                <h2 className="mb-1">
                  {resultMode === "nlp" ? "Best matching PGs" : "Recommended PGs"} ({results.length})
                </h2>
                {priorityEntries.length > 0 && (
                  <p className="location-note mb-0">
                    Auto-prioritized: {priorityEntries.map(([label, value]) => `${label} ${value}%`).join(" · ")}
                  </p>
                )}
              </div>
            </div>

            {results.map((item) => {
              const {
                property,
                score,
                confidence,
                locationPrecision,
                reasons = [],
                rent,
                commuteDetails = [],
                nearbyHighlights = [],
                monthlyTravelCost,
                estimatedMonthlyTotal,
                openInMapsLink,
                directionsLink,
              } = item;
              const detailData = expandedAnalysis[property._id];
              const isLoadingDetail = Boolean(analysisLoading[property._id]);
              const detailError = analysisErrors[property._id];

              return (
                <article className="location-recommendation-card" key={property._id}>
                  <div className="location-match-score">
                    <strong>{score}</strong>
                    <span>/100 match</span>
                    <small className="location-confidence">{confidence} conf.</small>
                  </div>

                  <div className="location-card-body">
                    <div className="location-card-head">
                      <h3>{property.title}</h3>
                      <span className="location-chip location-chip--subtle">
                        <i className={`bi ${locationPrecision === "exact" ? "bi-pin-map-fill" : "bi-geo"}`} />
                        {locationPrecision === "exact" ? "Exact location" : locationPrecision === "hidden" ? "Private location" : "Approximate area"}
                      </span>
                    </div>
                    <p className="location-card-meta">
                      {[property.locality, property.city].filter(Boolean).join(", ")}
                      {" · "}
                      <strong>₹{Number(rent ?? property.rent).toLocaleString("en-IN")}/month</strong>
                      {monthlyTravelCost != null && estimatedMonthlyTotal != null && (
                        <span>
                          {" · "}Est. travel ₹{Number(monthlyTravelCost).toLocaleString("en-IN")} (Total ₹{Number(estimatedMonthlyTotal).toLocaleString("en-IN")}/mo)
                        </span>
                      )}
                    </p>

                    {commuteDetails.length > 0 && (
                      <div className="location-commute-row">
                        {commuteDetails.map((commute, idx) => (
                          <span key={`${commute.placeName}-${idx}`} className="location-chip">
                            <i className="bi bi-sign-turn-right" />
                            {commute.placeName}: {commute.durationMinutes} min ({commute.distanceKm} km, {formatMode(commute.travelMode)})
                            <small className="ms-1 opacity-75">
                              {commute.source === "google_routes" ? "Google Routes" : "straight-line est."}
                            </small>
                          </span>
                        ))}
                      </div>
                    )}

                    {reasons.length > 0 && (
                      <ul>
                        {reasons.slice(0, 5).map((reason) => <li key={reason}>{reason}</li>)}
                      </ul>
                    )}

                    {nearbyHighlights.length > 0 && (
                      <div className="location-nearby-pills" aria-label="Nearby essentials">
                        {nearbyHighlights.map((place) => (
                          <a
                            key={`${place.category}-${place.placeId}`}
                            href={place.googleMapsLink}
                            target="_blank"
                            rel="noreferrer"
                            className="location-nearby-pill"
                            title={place.address || place.placeName}
                          >
                            <i className={`bi ${CATEGORY_ICONS[place.category] || "bi-geo-alt"}`} />
                            <span>{place.categoryLabel}: {place.placeName}</span>
                            {place.straightLineDistanceKm != null && <small>{place.straightLineDistanceKm} km</small>}
                          </a>
                        ))}
                      </div>
                    )}

                    {detailError && <p className="location-error-inline mt-2 mb-0">{detailError}</p>}

                    {detailData?.facilities?.length > 0 && (
                      <div className="location-nearby-detail">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <strong>Nearby places ({detailData.locationPrecision === "exact" ? "from exact property pin" : "around public area"})</strong>
                          <small className="location-note">Walking times from Google Routes where available</small>
                        </div>
                        <div className="location-nearby-grid">
                          {detailData.facilities.slice(0, 14).map((facility) => (
                            <div className="location-nearby-item" key={`${facility.category}-${facility.placeId}`}>
                              <div>
                                <i className={`bi ${CATEGORY_ICONS[facility.category] || "bi-geo-alt"} me-1`} />
                                <strong>{facility.placeName}</strong>
                                <small className="d-block">
                                  {facility.categoryLabel}
                                  {facility.routeDistanceKm != null
                                    ? ` · ${facility.routeDistanceKm} km walk`
                                    : facility.straightLineDistanceKm != null
                                      ? ` · ${facility.straightLineDistanceKm} km straight-line`
                                      : ""}
                                  {facility.walkingTimeMinutes != null && ` · ${facility.walkingTimeMinutes} min walk`}
                                  {facility.rating != null && ` · ★ ${facility.rating}`}
                                </small>
                              </div>
                              <div className="location-nearby-links">
                                {facility.googleMapsLink && (
                                  <a href={facility.googleMapsLink} target="_blank" rel="noreferrer">Map</a>
                                )}
                                {facility.directionsLink && (
                                  <a href={facility.directionsLink} target="_blank" rel="noreferrer">Directions</a>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="location-card-actions">
                    <Link className="btn btn-primary btn-sm" to={`/properties/${property._id}`}>
                      View property
                    </Link>
                    {openInMapsLink && (
                      <a className="btn btn-outline-primary btn-sm" href={openInMapsLink} target="_blank" rel="noreferrer">
                        <i className="bi bi-map me-1" /> Open in Maps
                      </a>
                    )}
                    {directionsLink && (
                      <a className="btn btn-outline-primary btn-sm" href={directionsLink} target="_blank" rel="noreferrer">
                        <i className="bi bi-signpost-2 me-1" /> Get Directions
                      </a>
                    )}
                    {locationPrecision !== "hidden" && (
                      <button
                        type="button"
                        className="btn btn-light btn-sm"
                        onClick={() => toggleNearbyDetails(property._id)}
                        disabled={isLoadingDetail}
                      >
                        <BusyLabel busy={isLoadingDetail} label="Loading…">
                          {detailData ? "Hide nearby" : "Nearby details"}
                        </BusyLabel>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
