import type { CreatePackageBody, CreatePackageResult, Member } from '@omni/api-contract';
import { defaultPackageExpiry } from '@omni/booking-domain';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Switch, TextInput, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useDateText } from '../calendar/dates';
import { todayLocal, type PlainDate } from '../appointments/time';
import { useSubmit } from '../appointments/useSubmit';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { useFeedback } from '../ui/Feedback';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { invalidateMembers, refetchMemberOnConflict, useTrainers } from './queries';

export type AddKind = 'personal' | 'couples' | 'counselling';

const MAX_COUNT = 200;
const MAX_PRICE_MINOR = 10_000_000; // 100,000 ₪

/** The price typed in ₪ (comma or dot) as integer agorot; null when it is not a price from 0 to 100,000 ₪. */
export function priceToMinor(text: string): number | null {
  const v = text.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  const minor = Math.round(Number(v) * 100);
  return minor <= MAX_PRICE_MINOR ? minor : null;
}

/**
 * An expiry date as words with week and month steppers (no calendar widget): never before `min`. Optionally a
 * "no expiry" switch, which hides the steppers.
 */
export function ExpiryField({
  value,
  onChange,
  min,
  none,
  onNone,
  prefix,
}: {
  value: PlainDate;
  onChange: (d: PlainDate) => void;
  min: PlainDate;
  none: boolean;
  onNone: (v: boolean) => void;
  prefix: string;
}) {
  const { t } = useLocale();
  const { long } = useDateText();
  const step = (d: Temporal.DurationLike) => {
    const next = value.add(d, { overflow: 'constrain' });
    onChange(Temporal.PlainDate.compare(next, min) < 0 ? min : next);
  };
  return (
    <View style={styles.gap}>
      <Text variant="muted">{t('packages.expiry')}</Text>
      {none ? null : (
        <>
          <Text testID={`${prefix}-date`}>{long(value)}</Text>
          <View style={styles.row}>
            <View style={styles.grow}>
              <Button title={t('packages.weekBack')} variant="secondary" onPress={() => step({ weeks: -1 })} testID={`${prefix}-week-back`} />
            </View>
            <View style={styles.grow}>
              <Button title={t('packages.weekFwd')} variant="secondary" onPress={() => step({ weeks: 1 })} testID={`${prefix}-week-fwd`} />
            </View>
          </View>
          <View style={styles.row}>
            <View style={styles.grow}>
              <Button title={t('packages.monthBack')} variant="secondary" onPress={() => step({ months: -1 })} testID={`${prefix}-month-back`} />
            </View>
            <View style={styles.grow}>
              <Button title={t('packages.monthFwd')} variant="secondary" onPress={() => step({ months: 1 })} testID={`${prefix}-month-fwd`} />
            </View>
          </View>
        </>
      )}
      <View style={styles.switchRow}>
        <Text style={styles.grow}>{t('packages.noExpiry')}</Text>
        <Switch testID={`${prefix}-no-expiry`} value={none} onValueChange={onNone} accessibilityLabel={t('packages.noExpiry')} />
      </View>
    </View>
  );
}

/**
 * Enter a package (D101, plan 21 ruling 5): a count of 1 to 200, an expiry (default one year, D161, or none) and an
 * optional price per unit typed in ₪ and sent as agorot. A member with a live partner can get a couples package, which
 * credits both partners. A personal package for a member with no trainer needs the first trainer. A tap with something
 * missing shows a red line under the field and sends nothing (D238).
 */
export function AddPackageSheet({
  member,
  kind: initialKind,
  visible,
  onClose,
  onDone,
}: {
  member: Member;
  kind: AddKind;
  visible: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { t, tAbout } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const today = todayLocal();
  const [kind, setKind] = useState<AddKind>(initialKind);
  const [count, setCount] = useState('');
  const [price, setPrice] = useState('');
  const [expiry, setExpiry] = useState<PlainDate>(() => defaultPackageExpiry(today));
  const [noExpiry, setNoExpiry] = useState(false);
  const [trainer, setTrainer] = useState<string | null>(null);
  const [countError, setCountError] = useState(false);
  const [priceError, setPriceError] = useState(false);
  const [trainerError, setTrainerError] = useState(false);
  const countRef = useRef<ComponentRef<typeof TextInput>>(null);
  const trainers = useTrainers().trainers;

  const canCouples = initialKind === 'personal' && member.partner !== null && (role === 'consultant' || role === 'manager');
  const needsTrainer = kind === 'personal' && member.assigned_trainer === null;

  const { submit, pending, error, reset } = useSubmit<CreatePackageBody, CreatePackageResult>(async (body, m) => {
    try {
      return await api.createPackage(branchId, member.id, body, role!, m);
    } catch (e) {
      await refetchMemberOnConflict(qc, api, branchId, member.id, role!, e);
      throw e;
    }
  });

  const confirm = async () => {
    if (!role) return;
    const n = /^\d{1,4}$/.test(count.trim()) ? Number(count.trim()) : 0;
    const countBad = n < 1 || n > MAX_COUNT;
    const minor = price.trim() === '' ? undefined : (priceToMinor(price) ?? null);
    const priceBad = minor === null;
    const trainerBad = needsTrainer && !trainer;
    setCountError(countBad);
    setPriceError(priceBad);
    setTrainerError(trainerBad);
    if (countBad || priceBad || trainerBad) {
      if (countBad) countRef.current?.focus();
      return;
    }
    const body: CreatePackageBody = {
      kind,
      count: n,
      ...(noExpiry ? {} : { expires_on: expiry.toString() }),
      ...(minor !== undefined ? { price_per_workout_minor: minor } : {}),
      ...(needsTrainer && trainer ? { first_trainer_staff_id: trainer } : {}),
      expected_member_version: member.version,
    };
    const done = await submit(body);
    if (!done) return;
    await invalidateMembers(qc);
    setCount('');
    setPrice('');
    onDone();
    success(t('feedback.packageAdded'));
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={t('packages.add')} testID="package-sheet">
      {error ? <Banner kind="error" message={errorText(error)} testID="package-error" /> : null}
      {canCouples ? (
        <View style={styles.gap}>
          <Text variant="muted">{t('packages.kindLabel')}</Text>
          <View style={styles.row}>
            {(['personal', 'couples'] as const).map((k) => (
              <Chip key={k} testID={`package-kind-${k}`} label={t(`package.kind.${k}`)} selected={kind === k} onPress={() => setKind(k)} />
            ))}
          </View>
        </View>
      ) : null}
      {kind === 'couples' && member.partner ? (
        <Text variant="muted" testID="package-couples-note">
          {t('packages.couplesNote', { name: member.partner.display_name })}
        </Text>
      ) : null}
      {needsTrainer ? (
        <View style={styles.gap}>
          <Text>{tAbout(member.form_of_address, 'packages.firstTrainer')}</Text>
          <View style={styles.row}>
            {trainers.map((p) => (
              <Chip
                key={p.id}
                testID={`package-trainer-${p.id}`}
                label={p.display_name}
                selected={p.id === trainer}
                onPress={() => {
                  setTrainer(p.id);
                  setTrainerError(false);
                }}
              />
            ))}
          </View>
          {trainerError ? (
            <Text variant="danger" testID="package-trainer-error">
              {t('reassign.pickRequired')}
            </Text>
          ) : null}
        </View>
      ) : null}
      <TextField
        label={t(kind === 'counselling' ? 'packages.countCounselling' : 'packages.countPersonal')}
        value={count}
        onChangeText={(v) => {
          setCount(v);
          setCountError(false);
        }}
        error={countError ? t('packages.countInvalid') : undefined}
        keyboardType="number-pad"
        inputRef={countRef}
        maxLength={4}
        testID="package-count"
      />
      <ExpiryField value={expiry} onChange={setExpiry} min={today} none={noExpiry} onNone={setNoExpiry} prefix="package" />
      <TextField
        label={t('packages.price')}
        value={price}
        onChangeText={(v) => {
          setPrice(v);
          setPriceError(false);
        }}
        error={priceError ? t('packages.priceInvalid') : undefined}
        keyboardType="decimal-pad"
        maxLength={9}
        testID="package-price"
      />
      <Button title={t('packages.confirm')} onPress={() => void confirm()} loading={pending} testID="package-confirm" />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grow: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
});
