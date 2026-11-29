// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeProvider } from '../../../src/renderer/app/Providers';
import { ChainLogo } from '../../../src/renderer/ui/ChainLogo';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

describe('ChainLogo (D540)', () => {
  it("shows the Gold's badge, with no text alternative, under the Gold's look", () => {
    const logo = render(
      <ThemeProvider brand="golds">
        <ChainLogo />
      </ThemeProvider>,
    ).querySelector('img[data-testid="chain-logo"]');
    expect(logo).not.toBeNull();
    expect(logo!.getAttribute('alt')).toBe('');
  });

  it('shows nothing under the GymBro look', () => {
    const host = render(
      <ThemeProvider brand="gymbro">
        <ChainLogo />
      </ThemeProvider>,
    );
    expect(host.querySelector('[data-testid="chain-logo"]')).toBeNull();
  });

  it("outside a theme the look is GymBro's, so no company's badge shows", () => {
    expect(render(<ChainLogo />).querySelector('[data-testid="chain-logo"]')).toBeNull();
  });
});
