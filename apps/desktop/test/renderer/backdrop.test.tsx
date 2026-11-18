// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import backdropCss from '../../src/renderer/auth/backdrop.css?raw';
import { Backdrop } from '../../src/renderer/auth/Backdrop';
import { cleanup, render, stubMatchMedia } from './helpers';

function move(x: number, y: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y }));
  });
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  window.innerWidth = 1000;
  window.innerHeight = 800;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('sign-in backdrop', () => {
  it('backdrop moves with the pointer', () => {
    stubMatchMedia(() => false);
    const el = render(<Backdrop />).querySelector<HTMLElement>('.backdrop')!;
    expect(el.style.getPropertyValue('--bx')).toBe('50%');
    move(1000, 0); // top-right corner: the full 6% shift
    expect(el.style.getPropertyValue('--bx')).toBe('56%');
    expect(el.style.getPropertyValue('--by')).toBe('44%');
    move(500, 400);
    expect(el.style.getPropertyValue('--bx')).toBe('50%');
  });

  it('reduced motion keeps it still', () => {
    stubMatchMedia((q) => q.includes('prefers-reduced-motion'));
    const el = render(<Backdrop />).querySelector<HTMLElement>('.backdrop')!;
    move(1000, 0);
    expect(el.style.getPropertyValue('--bx')).toBe('50%');
    expect(el.style.getPropertyValue('--by')).toBe('50%');
  });

  it('is decoration only', () => {
    stubMatchMedia(() => false);
    const el = render(<Backdrop />).querySelector('.backdrop')!;
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });

  it('the GymBro rule keeps the three layers and the drift and names no accent, amber or palette colour', () => {
    const start = backdropCss.indexOf(":root[data-brand='gymbro'] .backdrop");
    expect(start).toBeGreaterThanOrEqual(0);
    // The dark rule and the light rule of the brand, each with its own three layers.
    const block = backdropCss.slice(start);
    expect(block.match(/radial-gradient\(/g)).toHaveLength(6);
    expect(block).toContain('var(--bx)');
    expect(block).toContain('var(--by)');
    for (const forbidden of ['--accent', '--amber', '--palette', 'orange']) expect(block).not.toContain(forbidden);
  });
});
