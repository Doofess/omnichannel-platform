import type { Member } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { apptKeys } from './queries';

const DEBOUNCE_MS = 300;

/**
 * Finds the member to book for (ruling 6): the typed text is sent 300 ms after the last key. For a trainer session
 * `trainerId` narrows the list to that trainer's trainees. A member with a `disabledReason` is listed but cannot be
 * picked, and the reason shows as a word; by default that is an inactive member.
 */
export function MemberSearch({
  trainerId,
  onPick,
  selectedId,
  disabledReason,
}: {
  trainerId: string | null;
  onPick: (member: Member) => void;
  selectedId?: string;
  disabledReason?: (m: Member) => string | null;
}) {
  const api = useApi();
  const { t } = useLocale();
  const { colors } = useTheme();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setSearch(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [text]);

  const list = useQuery({
    queryKey: apptKeys.members(branchId, role, search, trainerId),
    enabled: role !== null,
    queryFn: () =>
      api.members(branchId, role!, {
        ...(trainerId ? { assigned_trainer_id: trainerId } : {}),
        ...(search ? { search } : {}),
      }),
    staleTime: 30_000,
  });
  const members = list.data?.data ?? [];
  const reasonOf = disabledReason ?? ((m: Member) => (m.bookable ? null : t('appointments.memberInactive')));

  return (
    <View testID="member-search-box" style={styles.gap}>
      <TextField label={t('appointments.memberSearch')} value={text} onChangeText={setText} testID="member-search" />
      {list.isError ? <Banner kind="error" message={errorText(list.error)} testID="member-error" /> : null}
      {list.isSuccess && members.length === 0 ? <Text variant="muted">{t('appointments.noMembers')}</Text> : null}
      {members.map((m) => {
        const on = m.id === selectedId;
        const reason = reasonOf(m);
        const blocked = reason !== null;
        return (
          <Pressable
            key={m.id}
            testID={`member-${m.id}`}
            accessibilityRole="button"
            accessibilityState={{ selected: on, disabled: blocked }}
            disabled={blocked}
            onPress={() => {
              if (!blocked) onPick(m);
            }}
            style={[
              styles.row,
              { borderColor: on ? colors.text : colors.border, backgroundColor: colors.surface },
              blocked && styles.dim,
            ]}
          >
            <View style={styles.grow}>
              <Text>{m.display_name}</Text>
              <Text>
                <Ltr>{m.phone_e164}</Ltr>
              </Text>
            </View>
            <View style={styles.side}>
              {reason ? <Text variant="muted">{reason}</Text> : null}
              {m.credit ? <Text variant="muted">{t('appointments.workoutsLeft', { n: m.credit.available })}</Text> : null}
              {m.couple_id != null && m.couples_credit ? (
                <Text variant="muted">{t('member.couplesLeft', { n: m.couples_credit.available })}</Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderWidth: 2,
    borderRadius: 12,
  },
  dim: { opacity: 0.6 },
  grow: { flex: 1, gap: 2 },
  side: { alignItems: 'flex-end', gap: 2 },
});
