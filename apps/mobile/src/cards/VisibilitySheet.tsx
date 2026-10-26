import type { StaffCard, VisibilityBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Switch, TextInput, View } from 'react-native';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { cardKey } from './queries';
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

/** The version the server checks for a row: a certificate has its own; the card, photo and background share the card's. */
function versionOf(card: StaffCard, r: Row): number {
  if (r.certificateId === undefined) return card.version;
  return card.certificates.find((c) => c.id === r.certificateId)?.version ?? card.version;
}

/**
 * The manager's hide/unhide sheet. Apply sends one call per changed row (card, photo, background, then certificates),
 * each with the version the previous call returned. A failure stops the sequence; rows already applied stay applied
 * and the next Apply sends only the rows that still differ from the latest card.
 */
export function VisibilitySheet({ card, onDone }: { card: StaffCard; onDone?: () => void }) {
  const { t } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const branchId = pilotBranchId();
  const { role } = useActingRole();
  const { colors } = useTheme();
  const save = useCardSave(branchId, card.staff_id, role);

  const [latest, setLatest] = useState(card);
  const [desired, setDesired] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rowsOf(card, () => '').map((r) => [r.key, r.hidden])),
  );
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [busy, setBusy] = useState(false);
  // A tap with nothing changed explains it; the line clears as a switch is flipped.
  const [unchanged, setUnchanged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = (k: 'card' | 'photo' | 'background' | 'certificate') => t(`visibility.${k}`);
  const rows = rowsOf(latest, label);
  const want = (r: Row) => desired[r.key] ?? r.hidden;
  const pending = rows.filter((r) => want(r) !== r.hidden);
  const reasonText = reason.trim();
  const canApply = pending.length > 0 && !busy && role !== null;

  const apply = async () => {
    if (busy || role === null) return;
    if (pending.length === 0) {
      setUnchanged(true);
      return;
    }
    if (!reasonText) {
      setReasonError(true);
      reasonRef.current?.focus();
      return;
    }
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
          expected_version: versionOf(current, r),
        });
        setLatest(current);
      }
      onDone?.();
      success(t('feedback.saved'));
    } catch (e) {
      // A conflict refetches the card into the cache, and every success was written there too, so the cache holds the
      // freshest card (and certificate versions, which move without the card's); the retry starts from it.
      const cached = qc.getQueryData<StaffCard>(cardKey(branchId, card.staff_id, role));
      if (cached) setLatest(cached);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box}>
      <Text variant="muted">{t('visibility.hiddenNote')}</Text>
      {error ? <Banner kind="error" message={error} testID="visibility-error" /> : null}
      {rows.map((r) => (
        <View style={styles.row} key={r.key}>
          <Text style={styles.grow}>{r.label}</Text>
          <Text variant="muted" testID={`vis-${r.key}-word`}>
            {want(r) ? t('visibility.hidden') : t('visibility.shown')}
          </Text>
          <Switch
            testID={`vis-${r.key}`}
            value={want(r)}
            onValueChange={(v) => {
              setUnchanged(false);
              setDesired((d) => ({ ...d, [r.key]: v }));
            }}
            trackColor={{ false: colors.muted, true: colors.accent }}
            thumbColor={want(r) ? colors.onAccent : colors.bg}
            disabled={busy}
            accessibilityLabel={r.label}
          />
        </View>
      ))}
      <TextField
        label={t('visibility.reason')}
        value={reason}
        onChangeText={(v) => {
          setReason(v);
          if (v.trim()) setReasonError(false);
        }}
        error={reasonError ? t('common.reasonRequired') : undefined}
        inputRef={reasonRef}
        maxLength={500}
        testID="reason-input"
      />
      {unchanged ? <Text variant="danger" testID="visibility-unchanged">{t('visibility.unchanged')}</Text> : null}
      <Button title={t('visibility.apply')} onPress={() => void apply()} loading={busy} testID="visibility-apply" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.m },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  grow: { flex: 1 },
});
