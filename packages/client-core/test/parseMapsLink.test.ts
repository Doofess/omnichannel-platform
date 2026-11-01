import { expect, it } from 'vitest';
import { googleMapsCheckHref, parseMapsLink } from '../src/parseMapsLink.js';

const ok = { ok: true, lat: 32.0718, lng: 34.7867 };

it('reads @lat,lng,zoom', () => {
  expect(parseMapsLink('https://www.google.com/maps/place/X/@32.0718,34.7867,17z/data=1')).toEqual(ok);
});
it('reads ?q=lat,lng', () => {
  expect(parseMapsLink('https://www.google.com/maps?q=32.0718,34.7867')).toEqual(ok);
});
it('reads an encoded query=lat%2Clng', () => {
  expect(parseMapsLink('https://www.google.com/maps/search/?api=1&query=32.0718%2C34.7867')).toEqual(ok);
});
it('reads !3d!4d', () => {
  expect(parseMapsLink('https://www.google.com/maps/place/X/data=!4m2!3d32.0718!4d34.7867')).toEqual(ok);
});
it('reads plain "lat, lng"', () => {
  expect(parseMapsLink('32.0718, 34.7867')).toEqual(ok);
});
it('short links give short', () => {
  expect(parseMapsLink('https://maps.app.goo.gl/abc')).toEqual({ ok: false, reason: 'short' });
  expect(parseMapsLink('https://goo.gl/maps/abc')).toEqual({ ok: false, reason: 'short' });
});
it('lat 95 gives range', () => {
  expect(parseMapsLink('95, 34.7867')).toEqual({ ok: false, reason: 'range' });
});
it('random text gives unrecognised', () => {
  expect(parseMapsLink('random text')).toEqual({ ok: false, reason: 'unrecognised' });
});
it('a lone number is refused (unrecognised)', () => {
  expect(parseMapsLink('32.0718')).toEqual({ ok: false, reason: 'unrecognised' });
});
it('a place link with both !3d!4d and @ takes the place coordinates', () => {
  expect(parseMapsLink('https://www.google.com/maps/place/X/@32.0001,34.0001,17z/data=!4m2!3d32.0718!4d34.7867')).toEqual(ok);
});
it('reads a link the desktop browser gives (/maps/place/.../@lat,lng,17z/data=...)', () => {
  const link =
    'https://www.google.com/maps/place/%D7%92%D7%95%D7%9C%D7%93%D7%A1+%D7%92%D7%99%D7%9D/@32.0718,34.7867,17z/data=!3m1!4b1!4m6!3m5!1s0x151d4b9c0c0c0c0d:0x1!8m2!3d32.0718!4d34.7867!16s%2Fg%2F1';
  expect(parseMapsLink(link)).toEqual({ ...ok, placeRef: 'cid:1' }); // the fixture's own CID is 0x1
  expect(parseMapsLink('https://www.google.com/maps/place/Gym/@32.0718,34.7867,17z/data=1')).toEqual(ok);
});
it('the check link opens the pin in Google Maps', () => {
  expect(googleMapsCheckHref(32.0718, 34.7867)).toBe('https://www.google.com/maps/search/?api=1&query=32.0718,34.7867');
});
const goldsLink =
  "https://www.google.com/maps/place/Gold's+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374!16s%2Fg%2F11xf_m5btf?entry=ttu&g_ep=EgoyMDI2MTAyMC4wIKXMDSoASAFQAw%3D%3D";
it('a place link carries the place reference as its CID', () => {
  expect(parseMapsLink(goldsLink)).toEqual({ ok: true, lat: 32.0707449, lng: 34.7852374, placeRef: 'cid:12055265098142397743' });
});
it('the CID reads hex parts of any length', () => {
  expect(parseMapsLink('https://www.google.com/maps/place/X/data=!1s0x1:0xff!3d1!4d2')).toEqual({ ok: true, lat: 1, lng: 2, placeRef: 'cid:255' });
});
it('plain coordinates and an @-only link carry no place reference', () => {
  expect(parseMapsLink('32.0718, 34.7867')).not.toHaveProperty('placeRef');
  expect(parseMapsLink('https://www.google.com/maps/place/Gym/@32.0718,34.7867,17z/data=1')).not.toHaveProperty('placeRef');
});
it('a query_place_id or place_id: link carries that id', () => {
  expect(parseMapsLink('https://www.google.com/maps/search/?api=1&query=32.0718%2C34.7867&query_place_id=ChIJabc_DEF-1')).toEqual({
    ok: true, lat: 32.0718, lng: 34.7867, placeRef: 'ChIJabc_DEF-1',
  });
  expect(parseMapsLink('https://www.google.com/maps/place/X/@32.0718,34.7867,17z/data=!4m2!3d32.0718!4d34.7867?q=place_id:ChIJxyz')).toMatchObject({ placeRef: 'ChIJxyz' });
});
it('the check link opens the place by CID when there is one', () => {
  expect(googleMapsCheckHref(32.0707449, 34.7852374, 'cid:12055265098142397743')).toBe('https://maps.google.com/?cid=12055265098142397743');
  expect(googleMapsCheckHref(1, 2, 'ChIJabc')).toBe('https://www.google.com/maps/search/?api=1&query=1,2&query_place_id=ChIJabc');
  expect(googleMapsCheckHref(1, 2, 'cid:12x')).toBe('https://www.google.com/maps/search/?api=1&query=1,2');
});
