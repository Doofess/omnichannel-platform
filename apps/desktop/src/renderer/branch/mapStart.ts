export type MapPin = { lat: number; lng: number };

// The city centre of Tel Aviv-Yafo: where the map opens when there is no pin yet (the phone app's start point too).
const CITY: MapPin = { lat: 32.0853, lng: 34.7818 };
const CITY_ZOOM = 12;
const PIN_ZOOM = 16;

/** Where the branch map opens: on the pin when there is one, else on the city. */
export function mapStart(lat: number | null, lng: number | null): { center: MapPin; zoom: number } {
  return lat !== null && lng !== null ? { center: { lat, lng }, zoom: PIN_ZOOM } : { center: CITY, zoom: CITY_ZOOM };
}
