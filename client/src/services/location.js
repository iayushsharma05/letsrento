export const LOCATION_STORAGE_KEY = "letsrento_nearby_location";

export const getSavedLocation = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCATION_STORAGE_KEY) || "null");
    if (Number.isFinite(saved?.lat) && Number.isFinite(saved?.lng)) return { lat: saved.lat, lng: saved.lng };
  } catch {
    localStorage.removeItem(LOCATION_STORAGE_KEY);
  }
  return null;
};
