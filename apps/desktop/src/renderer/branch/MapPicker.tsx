import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useBridge, useT } from '../app/Providers';
import 'leaflet/dist/leaflet.css';
import './branchEdit.css';

export type MapPin = { lat: number; lng: number };

// The branch address area (Sarona, Tel Aviv): where the map starts when there is no pin yet.
const SARONA: MapPin = { lat: 32.0717, lng: 34.7865 };
const START_ZOOM = 16;
const OSM_COPYRIGHT = 'https://www.openstreetmap.org/copyright';
/** A yellow dot with a black rim, drawn in CSS (no marker images; the default Leaflet ones are not used). */
const pinIcon = () => L.divIcon({ className: 'map-pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 14] });
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/**
 * A map to place the branch pin on (D264). The renderer has no network access, so the tiles are a `GridLayer` whose
 * tiles are filled from `window.desktop.map.tile` (main fetches them). The pin is a styled `divIcon`, so no image files
 * are needed. Click to place the pin; with the map focused the arrow keys pan and + / - zoom (Leaflet's keyboard
 * handler). `onPick` gets the clicked point rounded to 6 decimals.
 */
export function MapPicker({ lat, lng, onPick }: { lat: number | null; lng: number | null; onPick(lat: number, lng: number): void }) {
  const bridge = useBridge();
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  // The first render's pin decides where the map opens; later pins move it only when they leave the view.
  const start = useRef<MapPin>(lat !== null && lng !== null ? { lat, lng } : SARONA);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const m = L.map(el, {
      center: [start.current.lat, start.current.lng],
      zoom: START_ZOOM,
      minZoom: 2,
      maxZoom: 19,
      maxBounds: [
        [-85, -180],
        [85, 180],
      ],
      maxBoundsViscosity: 1,
      attributionControl: false,
      zoomControl: false,
      keyboard: true,
    });
    L.control.zoom({ zoomInTitle: t('viewer.zoomIn'), zoomOutTitle: t('viewer.zoomOut') }).addTo(m);

    const Tiles = L.GridLayer.extend({
      createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        const n = 2 ** coords.z;
        if (coords.y < 0 || coords.y >= n) {
          done(undefined, img);
          return img;
        }
        const x = ((coords.x % n) + n) % n;
        void bridge.map.tile(coords.z, x, coords.y).then(
          (result) => {
            if (result.ok) {
              img.onload = () => done(undefined, img);
              img.onerror = () => done(new Error('tile'), img);
              img.src = result.data;
            } else {
              done(new Error('tile'), img);
            }
          },
          () => done(new Error('tile'), img),
        );
        return img;
      },
    });
    new (Tiles as unknown as new (o: L.GridLayerOptions) => L.GridLayer)({ maxZoom: 19, tileSize: 256 }).addTo(m);

    marker.current =
      lat !== null && lng !== null ? L.marker([lat, lng], { icon: pinIcon(), interactive: false, keyboard: false }).addTo(m) : null;

    m.on('click', (e: L.LeafletMouseEvent) => {
      const at = e.latlng.wrap();
      pickRef.current(round6(at.lat), round6(at.lng));
    });
    map.current = m;
    // The map is built while the dialog may still be closed (0x0); re-measure whenever the stage gets a size.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => m.invalidateSize());
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // The map is built once; later pins are applied by the effect below.
  }, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (lat === null || lng === null) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (marker.current) marker.current.setLatLng([lat, lng]);
    else {
        marker.current = L.marker([lat, lng], { icon: pinIcon(), interactive: false, keyboard: false }).addTo(m);
    }
    if (!m.getBounds().contains([lat, lng])) m.panTo([lat, lng]);
  }, [lat, lng]);

  return (
    <div className="mp">
      <div ref={stage} className="mp-stage" data-testid="map-picker" role="application" aria-label={t('branch.location.mapLabel')} />
      <a className="mp-credit" href={OSM_COPYRIGHT} target="_blank" rel="noreferrer">
        © OpenStreetMap contributors
      </a>
    </div>
  );
}
