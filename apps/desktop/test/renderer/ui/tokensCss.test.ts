import { describe, expect, it } from 'vitest';
import { themeVars } from '../../../src/renderer/ui/tokens.css';

// D533: every yellow button takes the soft tone, carried to the style sheets as --accent-soft / --on-accent-soft.
describe('the soft-tone variables', () => {
  it('carry the soft pair of each brand and mode', () => {
    expect([themeVars('light', 'golds')['--accent-soft'], themeVars('light', 'golds')['--on-accent-soft']]).toEqual(['#FFE48A', '#111111']);
    expect([themeVars('dark', 'golds')['--accent-soft'], themeVars('dark', 'golds')['--on-accent-soft']]).toEqual(['#4A3D00', '#FFE48A']);
    expect([themeVars('light', 'gymbro')['--accent-soft'], themeVars('light', 'gymbro')['--on-accent-soft']]).toEqual(['#CCCCC8', '#111111']);
    expect([themeVars('dark', 'gymbro')['--accent-soft'], themeVars('dark', 'gymbro')['--on-accent-soft']]).toEqual(['#575757', '#F5F5F5']);
  });

  it('keep the bright accent for the marks', () => {
    expect(themeVars('light', 'golds')['--accent']).toBe('#FFC800');
  });
});
