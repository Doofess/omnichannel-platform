// Weekday labels come from the catalog, never from Date, so the device zone must not matter (Review Focus 5).
process.env.TZ = 'Europe/London';

import { t as translate } from '@omni/strings';
import { clampMinutes, formatSlot, gridTimes } from '../../src/members/slots';

const he = (k: Parameters<typeof translate>[0], a?: Record<string, string | number>) =>
  translate(k, { lang: 'he', form: 'slash' }, a);
const en = (k: Parameters<typeof translate>[0], a?: Record<string, string | number>) =>
  translate(k, { lang: 'en', form: 'slash' }, a);

it('the grid runs 06:00 to 22:30 every 30 minutes', () => {
  const g = gridTimes();
  expect(g).toHaveLength(34);
  expect(g[0]).toBe('06:00');
  expect(g[1]).toBe('06:30');
  expect(g[33]).toBe('22:30');
});

it('minutes are clamped to 15..240 in steps of 15', () => {
  expect(clampMinutes(10)).toBe(15);
  expect(clampMinutes(250)).toBe(240);
  expect(clampMinutes(62)).toBe(60);
  expect(clampMinutes(60)).toBe(60);
});

it('a slot reads weekday 0 as Sunday and keeps the local time as sent', () => {
  const slot = { weekday: 0, local_time: '19:00', duration_minutes: 60 };
  expect(formatSlot(slot, he)).toBe('יום א׳ 19:00 · 60 דקות');
  expect(formatSlot(slot, en).startsWith('Sun')).toBe(true);
  expect(formatSlot({ weekday: 5, local_time: '07:30', duration_minutes: 45 }, en)).toBe('Fri 07:30 · 45 min');
});
