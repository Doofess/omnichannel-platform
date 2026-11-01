import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { Screen } from '../src/ui/Screen';

// A screen under a transparent (glass) stack header must start below that header, or its first lines are hidden.
// Found on the Android walkthrough: the appointment detail's title and date sat under the header.
async function paddingTopOf(header: number | undefined): Promise<number> {
  await render(
    <ThemeProvider>
      <HeaderHeightContext.Provider value={header}>
        <Screen>
          <Text>body</Text>
        </Screen>
      </HeaderHeightContext.Provider>
    </ThemeProvider>,
  );
  let node = screen.getByText('body').parent;
  while (node) {
    const pad = StyleSheet.flatten(node.props.contentContainerStyle ?? node.props.style)?.paddingTop;
    if (typeof pad === 'number') return pad;
    node = node.parent;
  }
  throw new Error('no padded container');
}

describe('Screen under a header', () => {
  it('clears a stack header taller than the status bar inset', async () => {
    expect(await paddingTopOf(120)).toBeGreaterThanOrEqual(120);
  });

  it('keeps the status bar padding when there is no header', async () => {
    expect(await paddingTopOf(undefined)).toBeLessThan(120);
  });
});
