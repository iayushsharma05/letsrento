import api from "./api";

export const getLocationPreferences = async () => (await api.get("/location-preferences")).data;
export const saveLocationPreferences = async (payload) => (await api.post("/location-preferences", payload)).data;
export const patchLocationDestination = async (id, payload) => (await api.patch(`/location-preferences/${id}`, payload)).data;
export const deleteLocationDestination = async (id) => (await api.delete(`/location-preferences/${id}`)).data;
export const searchLocationPlaces = async (query, signal) => (
  await api.get("/location/places/autocomplete", { params: { query }, signal })
).data;
export const resolveLocationPlace = async (placeId, signal) => (
  await api.get("/location/places/resolve", { params: { placeId }, signal })
).data;
export const getLocationRecommendations = async (payload = {}) => (await api.post("/recommendations/location-match", payload)).data;
export const compareLocationProperties = async (propertyIds) => (await api.post("/recommendations/compare", { propertyIds })).data;
export const naturalLanguageLocationSearch = async (query, selectedPlaceId = "") => (
  await api.post("/search/natural-language", selectedPlaceId ? { query, selectedPlaceId } : { query })
).data;
export const analyzePropertyLocation = async (propertyId, radiusMeters = 2500) => (
  await api.post(`/properties/${propertyId}/location-analysis`, { radiusMeters })
).data;
