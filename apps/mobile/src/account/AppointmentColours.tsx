import type { ColourKey } from '@omni/booking-domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { resolveColour } from '@omni/booking-domain';
import { useErrorText } from '../auth/errors';
import { swatch } from '../appointments/colour';
import { ColourSheet } from '../appointments/ColourSheet';
import { invalidateBooking } from '../appointments/queries';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { ListRow } from '../ui/ListRow';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';

const KEY = ['my-colours'] as const;

/** Account > appointment colours (D246): the viewer's own colour per appointment type. Nobody else sees them (D210). */
export function AppointmentColours() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { t, lang } = useLocale();
  const errorText = useErrorText();
  const { colors } = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({ queryKey: KEY, queryFn: () => api.myColours() });
  const types = list.data?.types ?? [];
  const chosen = types.find((x) => x.appointment_type_id === open) ?? null;

  const pick = async (key: ColourKey | null) => {
    if (!chosen) return;
    setError(null);
    setOpen(null);
    try {
      await api.setTypeColour(chosen.appointment_type_id, key);
    } catch (e) {
      setError(errorText(e));
    }
    await queryClient.invalidateQueries({ queryKey: KEY });
    // Appointment lists and details resolve the type colour on the server, so they re-read too.
    await invalidateBooking(queryClient);
  };

  return (
    <Screen>
      <Text variant="muted">{t('colours.hint')}</Text>
      {error ? <Banner kind="error" message={error} /> : null}
      {list.isError ? <Banner kind="error" message={errorText(list.error)} /> : null}
      <View style={styles.list}>
        {types.map((x) => (
          <ListRow
            key={x.appointment_type_id}
            testID={`type-colour-${x.appointment_type_id}`}
            title={lang === 'en' ? (x.name_en ?? x.name_he) : x.name_he}
            subtitle={t(`colour.name.${x.colour.key}`)}
            leading={<View testID={`type-colour-dot-${x.appointment_type_id}`} style={[styles.dot, { backgroundColor: swatch(colors, x.colour.key) }]} />}
            onPress={() => setOpen(x.appointment_type_id)}
          />
        ))}
      </View>
      {chosen ? (
        <ColourSheet
          visible
          level="type"
          current={chosen.colour}
          inherited={resolveColour({ appointmentKey: null, typeKey: null, kind: chosen.kind }).key}
          onPick={(k) => void pick(k)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  dot: { width: 20, height: 20, borderRadius: 10 },
});
