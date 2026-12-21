export const LOCATION_STORAGE_KEY = "letsrento_nearby_location";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org";

const normalizeLocation = (result) => ({
  label: result.display_name || "",
  latitude: Number(result.lat),
  longitude: Number(result.lon),
  address: result.address || {},
});

export const searchLocations = async (query) => {
  const params = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    limit: "5",
    q: query.trim(),
  });
  const response = await fetch(`${NOMINATIM_URL}/search?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Location search failed.");
  const results = await response.json();
  return results.map(normalizeLocation).filter((result) => Number.isFinite(result.latitude) && Number.isFinite(result.longitude));
};

export const reverseGeocode = async (latitude, longitude) => {
  const params = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    zoom: "18",
    lat: String(latitude),
    lon: String(longitude),
  });
  const response = await fetch(`${NOMINATIM_URL}/reverse?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Location lookup failed.");
  return normalizeLocation(await response.json());
};

export const getSavedLocation = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCATION_STORAGE_KEY) || "null");
    if (Number.isFinite(saved?.lat) && Math.abs(saved.lat) <= 90 &&
        Number.isFinite(saved?.lng) && Math.abs(saved.lng) <= 180) return { lat: saved.lat, lng: saved.lng };
  } catch {
    // A disabled storage API or malformed saved value should not block browsing.
  }
  return null;
};
