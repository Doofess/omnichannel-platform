import type { StaffCard, VisibilityBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useActingRole } from '../session/SessionProvider';
import { space } from '../theme/tokens';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { useCardSave } from './useCardSave';

type Row = { key: string; label: string; target: VisibilityBody['target']; certificateId?: string; hidden: boolean };

/** One row per thing a manager can hide, read from a card. Photo and background appear only when present. */
function rowsOf(card: StaffCard, label: (k: 'card' | 'photo' | 'background' | 'certificate') => string): Row[] {
  const rows: Row[] = [{ key: 'card', label: label('card'), target: 'card', hidden: card.hidden === true }];
  if (card.photo) rows.push({ key: 'photo', label: label('photo'), target: 'photo', hidden: card.photo_hidden === true });
  if (card.background)
    rows.push({ key: 'background', label: label('background'), target: 'background', hidden: card.background_hidden === true });
  for (const c of [...card.certificates].sort((a, b) => a.position - b.position))
    rows.push({ key: `cert-${c.id}`, label: c.title, target: 'certificate', certificateId: c.id, hidden: c.hidden === true });
  return rows;
}

/**
 * The manager's hide/unhide sheet. Apply sends one call per changed row (card, photo, background, then certificates),
 * each with the version the previous call returned. A failure stops the sequence; rows already applied stay applied
 * and the next Apply sends only the rows that still differ from the latest card.
 */
export function VisibilitySheet({ card, onDone }: { card: StaffCard; onDone?: () => void }) {
  const { t } = useLocale();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const save = useCardSave(branchId, card.staff_id, role);

  const [latest, setLatest] = useState(card);
  const [desired, setDesired] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rowsOf(card, () => '').map((r) => [r.key, r.hidden])),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = (k: 'card' | 'photo' | 'background' | 'certificate') => t(`visibility.${k}`);
  const rows = rowsOf(latest, label);
  const want = (r: Row) => desired[r.key] ?? r.hidden;
  const pending = rows.filter((r) => want(r) !== r.hidden);
  const reasonText = reason.trim();
  const canApply = pending.length > 0 && reasonText !== '' && !busy && role !== null;

  const apply = async () => {
    if (!canApply) return;
    setBusy(true);
    setError(null);
    let current = latest;
    try {
      for (const r of rowsOf(current, label)) {
        if (want(r) === r.hidden) continue;
        current = await save.setVisibility({
          target: r.target,
          ...(r.certificateId ? { certificate_id: r.certificateId } : {}),
          hidden: want(r),
          reason: reasonText,
          expected_version: current.version,
        });
        setLatest(current);
      }
      onDone?.();
    } catch (e) {
      // A conflict refetches the card into the cache; keep that newer version for the retry.
      const cached = qc.getQueryData<StaffCard>(['card', branchId, card.staff_id]);
      if (cached && cached.version > current.version) setLatest(cached);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box}>
      <Text variant="title">{t('visibility.title')}</Text>
      <Text variant="muted">{t('visibility.hiddenNote')}</Text>
      {error ? <Banner kind="error" message={error} testID="visibility-error" /> : null}
      {rows.map((r) => (
        <View style={styles.row} key={r.key}>
          <Text style={styles.grow}>{r.label}</Text>
          <Switch
            testID={`vis-${r.key}`}
            value={want(r)}
            onValueChange={(v) => setDesired((d) => ({ ...d, [r.key]: v }))}
            disabled={busy}
            accessibilityLabel={r.label}
          />
        </View>
      ))}
      <TextField
        label={t('visibility.reason')}
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        testID="reason-input"
      />
      <Button title={t('visibility.apply')} onPress={() => void apply()} disabled={!canApply} loading={busy} testID="visibility-apply" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.m },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  grow: { flex: 1 },
});
