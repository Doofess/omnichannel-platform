import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider';
import { tokens } from '../src/theme/tokens';

let latest: ReturnType<typeof useTheme>;
function Probe() {
  latest = useTheme();
  return <RN.Text testID="name">{latest.name}</RN.Text>;
}

afterEach(() => jest.restoreAllMocks());

it('follows the device scheme when the preference is system and persists a choice', async () => {
  jest.spyOn(RN, 'useColorScheme').mockReturnValue('dark');
  await render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  );
  expect(screen.getByTestId('name').props.children).toBe('dark');
  expect(latest.preference).toBe('system');
  expect(latest.colors).toEqual(tokens.dark);

  await act(async () => {
    await latest.setPreference('light');
  });
  expect(screen.getByTestId('name').props.children).toBe('light');
  expect(await AsyncStorage.getItem('theme-preference')).toBe('light');
});

it('keeps yellow as fill and dark text on it in both themes', () => {
  expect(tokens.light.accent).toBe('#FFC800');
  expect(tokens.dark.accent).toBe('#FFC800');
  expect(tokens.light.onAccent).toBe('#111111');
  expect(tokens.dark.onAccent).toBe('#111111');
});
