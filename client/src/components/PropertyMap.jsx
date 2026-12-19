import { useEffect } from "react";
import L from "leaflet";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";

const markerIcon = new L.Icon({
  iconUrl: new URL("leaflet/dist/images/marker-icon.png", import.meta.url).href,
  iconRetinaUrl: new URL("leaflet/dist/images/marker-icon-2x.png", import.meta.url).href,
  shadowUrl: new URL("leaflet/dist/images/marker-shadow.png", import.meta.url).href,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

const defaultCenter = [20.5937, 78.9629];

const MapClickHandler = ({ onSelect }) => {
  useMapEvents({
    click(event) {
      onSelect({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    },
  });
  return null;
};

const RecenterMap = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, Math.max(map.getZoom(), 14));
  }, [center, map]);
  return null;
};

const PropertyMap = ({ latitude, longitude, onSelect, height = 260, zoom = 15 }) => {
  const hasCoordinates = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
    && latitude !== "" && longitude !== "";
  const center = hasCoordinates ? [Number(latitude), Number(longitude)] : defaultCenter;

  return (
    <div className="property-leaflet-map" style={{ height }} role="region" aria-label={onSelect ? "Select property location on map" : "Property location map"}>
      <MapContainer center={center} zoom={hasCoordinates ? zoom : 5} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {onSelect && <MapClickHandler onSelect={onSelect} />}
        {onSelect && hasCoordinates && <RecenterMap center={center} />}
        {hasCoordinates && <Marker position={center} icon={markerIcon} />}
      </MapContainer>
      {onSelect && <span className="map-pick-hint"><i className="bi bi-cursor me-1" />Tap the map to place the property pin</span>}
    </div>
  );
};

export default PropertyMap;
