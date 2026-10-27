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
 * is a radio of at least 44 dp and the current one is checked. `level` says which override `current` reports: the
 * default is checked unless the viewer has set a colour at that level. A pick applies at once (no feedback window).
 */
export function ColourSheet({
  current,
  onPick,
  visible,
  onClose,
  level = 'appointment',
}: {
  current: AppointmentColour;
  onPick: (key: ColourKey | null) => void;
  visible: boolean;
  onClose: () => void;
  level?: 'appointment' | 'type';
}) {
  const { t } = useLocale();
  const { colors } = useTheme();
  const own = current.source === level;
  return (
    <Sheet visible={visible} onClose={onClose} title={t('colour.sheetTitle')} testID="colour-sheet">
      <Pressable
        testID="colour-default"
        accessibilityRole="radio"
        accessibilityState={{ checked: !own }}
        accessibilityLabel={t('colour.default')}
        onPress={() => onPick(null)}
        style={styles.default}
      >
        <Text style={{ fontWeight: own ? '400' : '700' }}>{own ? t('colour.default') : `✓ ${t('colour.default')}`}</Text>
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
    </Sheet>
  );
}

const styles = StyleSheet.create({
  default: { minHeight: 44, justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  cell: { width: '33.333%' },
});
