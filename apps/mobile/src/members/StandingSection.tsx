import type { Member } from '@omni/api-contract';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Text } from '../ui/Text';
import { useStandingAccess, useStandingSeries } from './queries';
import { StopSeriesSheet } from './SeriesForm';
import { useSkipText } from './skipText';
import { formatSlot } from './slots';

const APPOINTMENTS = '/(tabs)/appointments';
const SKIPS_SHOWN = 5;

/**
 * The member's standing weekly times (ruling 6): the series of the current trainer's profile that name this member
 * (also as partner), active ones first, stopped ones labelled. Shown, and requested, only to a manager and to the
 * member's own trainer (Review Focus 4).
 */
export function StandingSection({ member }: { member: Member }) {
  const router = useRouter();
  const { t } = useLocale();
  const errorText = useErrorText();
  const skipText = useSkipText();
  const { long } = useDateText();
  const { allowed, profileId } = useStandingAccess(member);
  const query = useStandingSeries(profileId, allowed);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  if (!allowed) return null;

  // Only the id is kept: the sheet reads the series from the query on every render, so a refetch after
  // VERSION_CONFLICT hands it the new version.
  const stopping = (query.data ?? []).find((s) => s.id === stoppingId) ?? null;
  const mine = (query.data ?? []).filter((s) => s.member_id === member.id || s.partner_member_id === member.id);
  const ordered = [...mine.filter((s) => s.state === 'active'), ...mine.filter((s) => s.state !== 'active')];
  return (
    <View testID="section-standing" style={styles.gap}>
      <Text variant="title">{t('standing.title')}</Text>
      {query.isError ? <Banner kind="error" message={errorText(query.error)} testID="standing-error" /> : null}
      {query.isSuccess && ordered.length === 0 ? <Text variant="muted">{t('standing.none')}</Text> : null}
      {ordered.map((s) => {
        const active = s.state === 'active';
        const skipped = (s.occurrences ?? []).filter((o) => o.outcome === 'skipped').slice(0, SKIPS_SHOWN);
        return (
          <Card key={s.id} testID={`series-${s.id}`}>
            <View style={styles.gap}>
              {!active ? <Text style={styles.bold}>{t('standing.stopped')}</Text> : null}
              {s.slots.map((sl) => (
                <Text key={sl.id}>{formatSlot(sl, t)}</Text>
              ))}
              {skipped.map((o) => (
                <Text key={`${o.local_date}-${o.local_time}`} variant="muted">
                  {t('standing.skipped', { date: long(o.local_date), reason: skipText(o.reason, member.form_of_address) })}
                </Text>
              ))}
              {active ? (
                <View style={styles.row}>
                  <Button
                    title={t('standing.edit')}
                    variant="secondary"
                    onPress={() => router.push(`${APPOINTMENTS}/standing/${member.id}?seriesId=${s.id}`)}
                    testID={`series-edit-${s.id}`}
                  />
                  <Button
                    title={t('standing.stop')}
                    variant="danger"
                    onPress={() => setStoppingId(s.id)}
                    testID={`series-stop-${s.id}`}
                  />
                </View>
              ) : null}
            </View>
          </Card>
        );
      })}
      {member.bookable ? (
        <Button
          title={t('standing.add')}
          variant="secondary"
          onPress={() => router.push(`${APPOINTMENTS}/standing/${member.id}`)}
          testID="standing-add"
        />
      ) : null}
      {stopping && profileId ? (
        <StopSeriesSheet series={stopping} profileId={profileId} visible onClose={() => setStoppingId(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  row: { flexDirection: 'row', gap: 8 },
  bold: { fontWeight: '700' },
});
