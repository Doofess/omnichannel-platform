import { describe, expect, it } from 'vitest';
import { mapStart } from '../../../src/renderer/branch/mapStart';

describe('where the branch map opens', () => {
  it('opens on the city at zoom 12 when there is no pin', () => {
    expect(mapStart(null, null)).toEqual({ center: { lat: 32.0853, lng: 34.7818 }, zoom: 12 });
  });

  it('opens on the pin at zoom 16 when there is one', () => {
    expect(mapStart(31.77, 35.21)).toEqual({ center: { lat: 31.77, lng: 35.21 }, zoom: 16 });
  });

  it('a half-set pin counts as no pin', () => {
    expect(mapStart(31.77, null).zoom).toBe(12);
    expect(mapStart(null, 35.21).zoom).toBe(12);
  });
});
