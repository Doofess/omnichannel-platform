import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import * as RN from 'react-native';
import { StyleSheet } from 'react-native';
import { LocaleProvider } from '../src/i18n/LocaleProvider';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { tokens } from '../src/theme/tokens';
import { Banner } from '../src/ui/Banner';
import { Button } from '../src/ui/Button';
import { CodeField } from '../src/ui/CodeField';
import { FeedbackProvider, useFeedback } from '../src/ui/Feedback';
import { ListRow } from '../src/ui/ListRow';
import { Ltr } from '../src/ui/Ltr';
import { MediaImage } from '../src/ui/MediaImage';
import { PeriodHeader } from '../src/ui/PeriodHeader';
import { Screen } from '../src/ui/Screen';
import { Segmented } from '../src/ui/Segmented';
import { Sheet } from '../src/ui/Sheet';
import { Text } from '../src/ui/Text';
import { TextField } from '../src/ui/TextField';

jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});

afterEach(() => jest.restoreAllMocks());

async function withTheme(scheme: 'light' | 'dark', ui: ReactElement) {
  jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
  return await render(<ThemeProvider>{ui}</ThemeProvider>);
}

type Node = { props: { style?: unknown }; parent: Node | null };

function flat(style: unknown): Record<string, unknown> {
  return (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
}

function fillBehind(node: Node): unknown {
  let cur: Node | null = node.parent;
  while (cur) {
    const bg = flat(cur.props?.style).backgroundColor;
    if (bg) return bg;
    cur = cur.parent;
  }
  return undefined;
}

describe.each(['light', 'dark'] as const)('primary Button in %s', (scheme) => {
  it('is dark text on the yellow fill', async () => {
    await withTheme(scheme, <Button title="Go" onPress={() => {}} testID="b" />);
    const label = screen.getByText('Go') as unknown as Node;
    expect(flat(label.props.style).color).toBe('#111111');
    expect(fillBehind(label)).toBe('#FFC800');
  });
});

it('Button keeps primary yellow fill with onAccent text', async () => {
  await withTheme('light', <Button title="Go" onPress={() => {}} />);
  const label = screen.getByText('Go') as unknown as Node;
  expect(flat(label.props.style).color).toBe(tokens.light.onAccent);
  expect(fillBehind(label)).toBe(tokens.light.accent);
});

it('never renders yellow text on a white or surface background (light theme)', async () => {
  await withTheme(
    'light',
    <Screen>
      <Text>plain</Text>
      <Text variant="title">title</Text>
      <Text variant="muted">muted</Text>
      <Button title="primary" onPress={() => {}} />
      <Button title="secondary" variant="secondary" onPress={() => {}} />
      <Button title="danger" variant="danger" onPress={() => {}} />
      <TextField label="Label" value="v" onChangeText={() => {}} error="bad" />
      <CodeField length={6} value="12" onChange={() => {}} />
      <ListRow title="row" subtitle="sub" onPress={() => {}} />
      <Banner kind="error" message="oops" />
      <Banner kind="success" message="ok" />
      <Ltr>+972 50-000-9999</Ltr>
    </Screen>,
  );
  const texts = screen.getAllByText(/.+/);
  expect(texts.length).toBeGreaterThan(8);
  for (const t of texts) {
    const color = String(flat(t.props.style).color ?? '').toUpperCase();
    expect(color).not.toBe('#FFC800');
    const bg = String(fillBehind(t as unknown as Node) ?? tokens.light.bg).toUpperCase();
    if (color === '#FFC800') {
      expect([tokens.light.bg, tokens.light.surface].map((c) => c.toUpperCase())).not.toContain(bg);
    }
  }
});

describe('Button press guard', () => {
  it.each([{ disabled: true }, { loading: true }])('ignores presses when %o', async (flag) => {
    const onPress = jest.fn();
    await withTheme('light', <Button title="Send" onPress={onPress} testID="b" {...flag} />);
    await fireEvent.press(screen.getByTestId('b'));
    await fireEvent.press(screen.getByTestId('b'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps its title as the accessible name while loading', async () => {
    await withTheme('light', <Button title="Send" onPress={() => {}} testID="b" loading />);
    expect(screen.getByTestId('b').props.accessibilityLabel).toBe('Send');
  });

  it('calls onPress when enabled', async () => {
    const onPress = jest.fn();
    await withTheme('light', <Button title="Send" onPress={onPress} testID="b" />);
    await fireEvent.press(screen.getByTestId('b'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

it('Ltr isolates a phone number inside RTL text', async () => {
  await withTheme(
    'light',
    <Text>
      {'שלום '}
      <Ltr>+972 50-000-9999</Ltr>
    </Text>,
  );
  // writingDirection is iOS-only; Android lays the number out by the LRI/PDI isolates around it.
  const phone = screen.getByText('\u2066+972 50-000-9999\u2069');
  expect(flat(phone.props.style).writingDirection).toBe('ltr');
});

it('CodeField takes digits only and signals one-time-code autofill', async () => {
  const onChange = jest.fn();
  await withTheme('light', <CodeField length={6} value="" onChange={onChange} testID="code" />);
  const input = screen.getByTestId('code');
  expect(input.props.textContentType).toBe('oneTimeCode');
  expect(input.props.autoComplete).toBe('one-time-code');
  await fireEvent.changeText(input, '12a3b4567');
  expect(onChange).toHaveBeenCalledWith('123456');
});

describe('Banner announcements', () => {
  it('an error is an accessible alert in an assertive live region, other kinds are polite', async () => {
    await withTheme(
      'light',
      <>
        <Banner kind="error" message="bad" />
        <Banner kind="info" message="fyi" testID="info" />
      </>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.props.accessible).toBe(true);
    expect(alert.props.accessibilityLiveRegion).toBe('assertive');
    expect(screen.getByTestId('info').props.accessibilityLiveRegion).toBe('polite');
  });
});

describe('TextField direction', () => {
  const style = (id: string) => flat(screen.getByTestId(id).props.style);

  it('phone and email inputs stay left to right and left aligned in an RTL layout', async () => {
    await withTheme(
      'light',
      <>
        <TextField label="p" value="" onChangeText={() => {}} keyboardType="phone-pad" testID="phone" />
        <TextField label="e" value="" onChangeText={() => {}} keyboardType="email-address" testID="email" />
      </>,
    );
    for (const id of ['phone', 'email']) {
      expect(style(id)).toMatchObject({ writingDirection: 'ltr', textAlign: 'left' });
    }
  });

  it('other inputs follow the layout direction', async () => {
    await withTheme('light', <TextField label="n" value="" onChangeText={() => {}} secure testID="plain" />);
    expect(style('plain').writingDirection).toBeUndefined();
    expect(style('plain').textAlign).toBeUndefined();
  });
});

describe('Sheet', () => {
  it('opens as a centered window, not a bottom pane (user preference, 2026-10-26)', async () => {
    await withTheme(
      'light',
      <LocaleProvider me={null}>
        <Sheet visible onClose={() => {}} title="Centered" testID="sheet">
          <Text>inside</Text>
        </Sheet>
      </LocaleProvider>,
    );
    expect(screen.getByTestId('sheet-modal').props.animationType).toBe('fade');
    expect(flat(screen.getByTestId('sheet').props.style).justifyContent).toBe('center');
    const panel = flat(screen.getByTestId('sheet-panel').props.style);
    expect(panel.borderRadius).toBeGreaterThan(0);
    expect(panel.borderTopStartRadius).toBeUndefined();
  });

  it.each(['light', 'dark'] as const)('has an opaque panel on Android in %s (a Modal has no blur target; a translucent fill let the page show through)', async (scheme) => {
    jest.replaceProperty(RN.Platform, 'OS', 'android');
    await withTheme(
      scheme,
      <LocaleProvider me={null}>
        <Sheet visible onClose={() => {}} title="Opaque" testID="sheet">
          <Text>inside</Text>
        </Sheet>
      </LocaleProvider>,
    );
    const fill = flat(screen.getByTestId('sheet-surface').props.style).backgroundColor as string;
    expect(fill).toBe(tokens[scheme].glassSolid);
  });

  it('shows its title and closes from the backdrop and the close button', async () => {
    const onClose = jest.fn();
    await withTheme(
      'light',
      <LocaleProvider me={null}>
        <Sheet visible onClose={onClose} title="Pick a time" testID="sheet">
          <Text>inside</Text>
        </Sheet>
      </LocaleProvider>,
    );
    expect(screen.getByText('Pick a time')).toBeTruthy();
    expect(screen.getByText('inside')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: /Close|סגירה/ }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('lifts its panel above the keyboard so a typed reason and the confirm button stay reachable', async () => {
    await withTheme(
      'light',
      <LocaleProvider me={null}>
        <Sheet visible onClose={() => {}} title="Reason" testID="sheet">
          <Text>inside</Text>
        </Sheet>
      </LocaleProvider>,
    );
    // KeyboardAvoidingView in padding mode measures itself and pads its bottom by the keyboard's height (0 here).
    const root = screen.getByTestId('sheet');
    expect(root.props.onLayout).toEqual(expect.any(Function));
    expect(flat(root.props.style).paddingBottom).toBe(0);
    expect(screen.getByText('inside')).toBeTruthy();
  });

  it('renders nothing when hidden', async () => {
    await withTheme(
      'light',
      <LocaleProvider me={null}>
        <Sheet visible={false} onClose={() => {}} title="Hidden title" testID="sheet" />
      </LocaleProvider>,
    );
    expect(screen.queryByText('Hidden title')).toBeNull();
  });
});

describe('Segmented', () => {
  it('calls onChange with the pressed option and marks the selected one', async () => {
    const onChange = jest.fn();
    await withTheme(
      'light',
      <Segmented
        options={[
          { value: 'upcoming', label: 'Upcoming' },
          { value: 'history', label: 'History' },
        ]}
        value="upcoming"
        onChange={onChange}
        testID="seg"
      />,
    );
    expect(screen.getByRole('button', { name: 'Upcoming' }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByText('History'));
    expect(onChange).toHaveBeenCalledWith('history');
  });
});

describe('Feedback window', () => {
  function Probe() {
    const { success } = useFeedback();
    return <Button title="go" onPress={() => success('התור נקבע', ['יום שני, 3 בנובמבר'])} testID="go" />;
  }

  it('success window shows title and lines and closes on סגירה', async () => {
    await withTheme(
      'light',
      <LocaleProvider me={{ language: 'he' } as never}>
        <FeedbackProvider>
          <Probe />
        </FeedbackProvider>
      </LocaleProvider>,
    );
    expect(screen.queryByTestId('success-modal')).toBeNull();
    await fireEvent.press(screen.getByTestId('go'));
    expect(screen.getByTestId('success-title')).toHaveTextContent('התור נקבע');
    expect(screen.getByText('יום שני, 3 בנובמבר')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('success-close'));
    expect(screen.queryByTestId('success-modal')).toBeNull();
  });
});

describe('Sheet scrolling', () => {
  it('sheet content scrolls', async () => {
    await withTheme(
      'light',
      <LocaleProvider me={null}>
        <Sheet visible onClose={() => {}} title="Tall" testID="x">
          <Text>inside</Text>
        </Sheet>
      </LocaleProvider>,
    );
    const scroll = within(screen.getByTestId('x-panel')).getByTestId('x-scroll');
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
  });
});

describe('MediaImage initials', () => {
  it('MediaImage shows initials without media', async () => {
    await withTheme('light', <MediaImage media={null} fallbackName="Dana Levi" style={{ width: 40, height: 40 }} accessibilityLabel="avatar" testID="av" />);
    expect(screen.getByText('DL', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText('▣')).toBeNull();
  });
  it('shows a plain surface without a name', async () => {
    await withTheme('light', <MediaImage media={null} style={{ width: 40, height: 40 }} accessibilityLabel="avatar" testID="av" />);
    expect(screen.queryByText('▣')).toBeNull();
  });
});

describe('PeriodHeader', () => {
  const header = (extra: Record<string, unknown> = {}) => (
    <LocaleProvider me={{ language: 'he' } as never}>
      <PeriodHeader
        testID="week-header"
        title="26 באוקטובר – 1 בנובמבר 2026"
        prevLabel="שבוע קודם"
        nextLabel="שבוע הבא"
        onPrev={onPrev}
        onNext={onNext}
        {...extra}
      />
    </LocaleProvider>
  );
  const onPrev = jest.fn();
  const onNext = jest.fn();
  beforeEach(() => {
    onPrev.mockReset();
    onNext.mockReset();
  });

  it('shows the title as a header between two worded buttons that call their handlers', async () => {
    await withTheme('light', header());
    expect(screen.getByTestId('week-header-title')).toHaveTextContent('26 באוקטובר – 1 בנובמבר 2026');
    expect(screen.getByTestId('week-header-title').props.accessibilityRole).toBe('header');
    expect(screen.getByText('שבוע קודם')).toBeTruthy();
    expect(screen.getByText('שבוע הבא')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('week-header-prev'));
    expect(onPrev).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('week-header-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('has a today button only with onToday', async () => {
    await withTheme('light', header());
    expect(screen.queryByTestId('week-header-today')).toBeNull();
    const onToday = jest.fn();
    await withTheme('light', header({ onToday }));
    await fireEvent.press(screen.getByTestId('week-header-today'));
    expect(onToday).toHaveBeenCalledTimes(1);
    expect(screen.getByText('היום')).toBeTruthy();
  });

  it('leaves out a button without its handler', async () => {
    await withTheme('light', header({ onPrev: undefined }));
    expect(screen.queryByTestId('week-header-prev')).toBeNull();
    expect(screen.getByTestId('week-header-next')).toBeTruthy();
  });
});
