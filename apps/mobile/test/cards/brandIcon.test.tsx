import { render, screen } from '@testing-library/react-native';
import { BRAND_ICONS } from '../../src/ui/brandIcons.generated';
import { BrandIcon, contrastRatio, iconColor } from '../../src/ui/BrandIcon';
import { ThemeProvider } from '../../src/theme/ThemeProvider';
import { tokens } from '../../src/theme/tokens';

it('contrastRatio(#000000, #FFFFFF) is 21', () => {
  expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
});

it('X logo on dark background falls back to text colour', () => {
  const { bg, text } = tokens.dark;
  expect(iconColor(BRAND_ICONS.x.hex, bg, text)).toBe(text);
});

it('Instagram keeps its brand colour on white', () => {
  const { bg, text } = tokens.light;
  expect(iconColor(BRAND_ICONS.instagram.hex, bg, text)).toBe(BRAND_ICONS.instagram.hex);
});

it('renders an icon for every platform, LinkedIn and website included', async () => {
  const platforms = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'website'] as const;
  await render(
    <ThemeProvider>
      {platforms.map((p) => (
        <BrandIcon key={p} platform={p} size={24} />
      ))}
    </ThemeProvider>,
  );
  for (const p of platforms) expect(screen.getByTestId(`brand-icon-${p}`)).toBeTruthy();
});
