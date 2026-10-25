import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import { glassMode, useMotionPrefs } from '../src/theme/motion';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { tokens } from '../src/theme/tokens';
import { glassHeaderOptions } from '../src/ui/GlassHeader';
import { surfaceTarget } from '../src/ui/GlassSurface';
import { Pressable3D } from '../src/ui/Pressable3D';

afterEach(() => jest.restoreAllMocks());

describe('glassMode', () => {
  const base = {
    os: 'ios' as const,
    iosLiquid: false,
    androidApi: 0,
    reduceTransparency: false,
    hasTarget: false,
  };
  it.each([
    ['iOS liquid', { ...base, iosLiquid: true }, 'liquid'],
    ['iOS liquid with reduce transparency', { ...base, iosLiquid: true, reduceTransparency: true }, 'solid'],
    ['iOS non-liquid', base, 'blur'],
    ['Android 31 with target', { ...base, os: 'android' as const, androidApi: 31, hasTarget: true }, 'blur'],
    ['Android 30 with target', { ...base, os: 'android' as const, androidApi: 30, hasTarget: true }, 'solid'],
    ['Android 31 without target', { ...base, os: 'android' as const, androidApi: 31 }, 'solid'],
  ])('%s', (_name, params, expected) => {
    expect(glassMode(params)).toBe(expected);
  });
});

it('useMotionPrefs follows reduceMotionChanged', async () => {
  let handler: ((v: boolean) => void) | undefined;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, h: (v: boolean) => void) => {
    if (name === 'reduceMotionChanged') handler = h;
    return { remove: () => {} };
  }) as never);
  const { result } = await renderHook(() => useMotionPrefs());
  expect(result.current.reduceMotion).toBe(false);
  await act(async () => handler?.(true));
  expect(result.current.reduceMotion).toBe(true);
});

it('Pressable3D does not animate when reduce motion is on', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  const timing = jest.spyOn(Animated, 'timing');
  await render(
    <ThemeProvider>
      <Pressable3D onPress={() => {}} testID="p">
        <Text>x</Text>
      </Pressable3D>
    </ThemeProvider>,
  );
  await act(async () => {});
  fireEvent(screen.getByTestId('p'), 'pressIn');
  fireEvent(screen.getByTestId('p'), 'pressOut');
  expect(timing).not.toHaveBeenCalled();
});

describe('glassHeaderOptions', () => {
  it.each(['light', 'dark'] as const)('tints the title and back button with the %s text colour', (name) => {
    const options = glassHeaderOptions(tokens[name]);
    expect(options.headerTintColor).toBe(tokens[name].text);
    expect(options.headerTitleStyle).toEqual({ color: tokens[name].text });
    expect(options.headerTransparent).toBe(true);
  });
});

describe('surfaceTarget', () => {
  const screenTarget = { current: null };
  const own = { current: null };
  it('a surface inside the screen blur target does not blur that target', () => {
    expect(surfaceTarget(undefined, screenTarget, true)).toBeNull();
  });
  it('headers and the tab bar outside it blur the focused screen', () => {
    expect(surfaceTarget(undefined, screenTarget, false)).toBe(screenTarget);
  });
  it('an explicit target wins', () => {
    expect(surfaceTarget(own, screenTarget, true)).toBe(own);
  });
});
