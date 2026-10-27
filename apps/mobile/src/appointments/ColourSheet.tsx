import type { AppointmentColour } from '@omni/api-contract';
import { COLOUR_KEYS, type ColourKey } from '@omni/booking-domain';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { useTheme } from '../theme/ThemeProvider';
import { ColourSwatch } from '../ui/ColourSwatch';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { swatch } from './colour';

/**
 * The colour picker (D246): "default" first, then the six palette colours in a 3x2 grid with their names. Every choice
 * is a radio of at least 44 dp and the current one is checked. "Default" names the colour it falls back to (`inherited`) and
 * draws it, so choosing it is never a blind choice. `level` says which override `current` reports: the
 * default is checked unless the viewer has set a colour at that level. A pick applies at once (no feedback window).
 */
export function ColourSheet({
  current,
  onPick,
  visible,
  onClose,
  level = 'appointment',
  inherited,
}: {
  current: AppointmentColour;
  onPick: (key: ColourKey | null) => void;
  visible: boolean;
  onClose: () => void;
  level?: 'appointment' | 'type';
  /** What "default" gives: the type colour (or kind default) at appointment level, the kind default at type level. Unknown: omitted. */
  inherited?: ColourKey | undefined;
}) {
  const { t } = useLocale();
  const { colors } = useTheme();
  const own = current.source === level;
  const defaultLabel = inherited ? t('colour.defaultNamed', { name: t(`colour.name.${inherited}`) }) : t('colour.default');
  return (
    <Sheet visible={visible} onClose={onClose} title={t(level === 'type' ? 'colour.typeSheetTitle' : 'colour.sheetTitle')} testID="colour-sheet">
      <View testID="colour-choices" accessibilityRole="radiogroup" style={styles.group}>
        <Pressable
          testID="colour-default"
          accessibilityRole="radio"
          accessibilityState={{ checked: !own }}
          accessibilityLabel={defaultLabel}
          onPress={() => onPick(null)}
          style={styles.default}
        >
          {inherited ? <View testID="colour-default-dot" style={[styles.dot, { backgroundColor: swatch(colors, inherited) }]} /> : null}
          <Text style={{ fontWeight: own ? '400' : '700' }}>{own ? defaultLabel : `✓ ${defaultLabel}`}</Text>
        </Pressable>
        <View style={styles.grid}>
          {COLOUR_KEYS.map((key) => (
            <View key={key} style={styles.cell}>
              <ColourSwatch
                testID={`colour-${key}`}
                color={swatch(colors, key)}
                label={t(`colour.name.${key}`)}
                selected={own && current.key === key}
                onPress={() => onPick(key)}
              />
            </View>
          ))}
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: 4 },
  default: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 20, height: 20, borderRadius: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  cell: { width: '33.333%' },
});
