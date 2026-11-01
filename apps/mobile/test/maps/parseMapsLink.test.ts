import { parseMapsLink } from '../../src/maps/parseMapsLink';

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
