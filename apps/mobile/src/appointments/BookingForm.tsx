import type { ActingRole } from '@omni/api-client';
import type { Appointment, AppointmentType, BookBody, Member, OverlapConflict } from '@omni/api-contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Temporal } from 'temporal-polyfill';
import { isApiProblem, useErrorText } from '../auth/errors';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useWhenLines } from '../appointments/useWhen';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { Ltr } from '../ui/Ltr';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Screen } from '../ui/Screen';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { ConsultantSheet } from '../members/ConsultantSheet';
import { useMember } from '../members/queries';
import { MemberSearch } from './MemberSearch';
import { OverlapSheet } from './OverlapSheet';
import { OtherConsultantSheet } from './OtherConsultantSheet';
import { OverrideSheet } from './OverrideSheet';
import { ProviderPicker, useProviderChoice } from './ProviderPicker';
import { apptKeys, invalidateBooking, keepOtherWeek, useAppointmentTypes } from './queries';
import { startsByDay } from './slots';
import { TimeChips } from './TimeChips';
import { addDays, formatTime, localDate, rangeOf, todayLocal, weekOf, type PlainDate } from './time';
import { useFirstFreeWeek } from './useFirstFreeWeek';
import { useSubmit } from './useSubmit';
import { WeekStrip } from './WeekStrip';

// The slot was taken, or is no longer offered (Review Focus 3): refetch and clear only the chosen time.
const SLOT_GONE = new Set(['SLOT_UNAVAILABLE', 'OUTSIDE_AVAILABILITY', 'PROVIDER_UNAVAILABLE']);
// A manager may book these without taking a workout from the package (ruling 8). The server honours
// credit_override for these two only: an expired package blocks new bookings for everyone (D115, D138).
const FUNDING = new Set(['NO_CREDIT', 'PARTNER_NO_CREDIT']);
const OVERLAP = 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED';
const OTHER_CONSULTANT = 'CONSULTANT_CONFIRMATION_REQUIRED';

/** The types a role may book (rulings 6 and 8; plan 21 ruling 3). A receptionist books consultant meetings only, never couples. */
export function typesForRole(types: readonly AppointmentType[], role: ActingRole): AppointmentType[] {
  const kinds: string[] =
    role === 'trainer'
      ? ['trainer_session', 'couples_session']
      : role === 'consultant'
        ? ['trainer_session', 'couples_session', 'consultant_meeting']
        : role === 'receptionist'
          ? ['consultant_meeting']
          : role === 'manager'
            ? ['trainer_session', 'couples_session', 'consultant_meeting']
            : [];
  return types.filter((x) => x.enabled && kinds.includes(x.kind));
}

type Step = 'none' | 'confirm' | 'overlap' | 'override' | 'other';
// What was added to the body after a first answer. It belongs to one body only, so it carries that body's key.
type Extras = { key: string; overlap?: string | undefined; reason?: string | undefined; other?: true | undefined };

const safeDate = (iso: string | undefined): PlainDate | null => {
  if (!iso) return null;
  try {
    return localDate(iso);
  } catch {
    return null;
  }
};

/** The staff booking form (ruling 6): type, provider, member, day and time, then confirm. */
export function BookingForm(props: {
  providerId?: string | undefined;
  typeId?: string | undefined;
  startsAt?: string | undefined;
  memberId?: string | undefined;
}) {
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const own = useMyCard(branchId, role);
  // The own staff id comes from the caller's own card; wait for it so a trainer is locked to the right provider.
  return (
    <Screen>
      {role !== null && !own.isPending ? (
        <Loaded
          {...props}
          ownStaffId={own.data?.staff_id ?? null}
          ownName={own.data?.display_name ?? null}
          role={role}
        />
      ) : null}
    </Screen>
  );
}

function Loaded({
  providerId: providerParam,
  typeId: typeParam,
  startsAt,
  memberId,
  ownStaffId,
  ownName,
  role,
}: {
  providerId?: string | undefined;
  typeId?: string | undefined;
  startsAt?: string | undefined;
  memberId?: string | undefined;
  ownStaffId: string | null;
  ownName: string | null;
  role: ActingRole;
}) {
  const router = useRouter();
  const api = useApi();
  const qc = useQueryClient();
  const { t, tAbout, lang } = useLocale();
  const dates = useDateText();
  const { success } = useFeedback();
  const whenLines = useWhenLines();
  const errorText = useErrorText();
  const branchId = pilotBranchId();

  // ---- type
  const types = useAppointmentTypes();
  const typeList = useMemo(() => typesForRole(types.data ?? [], role), [types.data, role]);
  const [pickedType, setPickedType] = useState<string | null>(typeParam ?? null);
  const type = typeList.find((x) => x.id === pickedType) ?? typeList[0] ?? null;
  const typeName = (x: AppointmentType) => (lang === 'he' ? x.name_he : (x.name_en ?? x.name_he));

  // ---- provider: the ones that can take this kind of type; a trainer is locked to themselves
  const choice = useProviderChoice(role, ownStaffId, true);
  const wantedKind = type?.kind === 'consultant_meeting' ? 'consultant' : 'trainer';
  const candidates = useMemo(
    () =>
      choice.locked
        ? []
        : choice.providers.filter((p) => p.provider_profiles.some((x) => x.enabled && x.kind === wantedKind)),
    [choice.locked, choice.providers, wantedKind],
  );
  const [pickedProvider, setPickedProvider] = useState<string | null>(providerParam ?? null);
  const listed = (id: string | null | undefined) => id != null && candidates.some((p) => p.id === id);
  // From the member page a workout is booked with that member's assigned trainer, unless a provider was named.
  const preset = useMember(memberId ?? '', memberId !== undefined);
  const memberTrainer = wantedKind === 'trainer' ? (preset.data?.assigned_trainer?.staff_id ?? null) : null;
  // A counselling meeting goes to the member's assigned consultant, unless a provider was named (plan 21, ruling 6).
  const [picked, setPicked] = useState<{ member: Member; scope: string } | null>(null);
  const memberConsultant =
    wantedKind === 'consultant' ? ((picked?.member ?? preset.data)?.assigned_consultant?.staff_id ?? null) : null;
  const providerId = choice.locked
    ? ownStaffId
    : listed(pickedProvider)
      ? pickedProvider
      : listed(memberTrainer)
        ? memberTrainer
        : listed(memberConsultant)
          ? memberConsultant
          : listed(choice.providerId)
            ? choice.providerId
            : (candidates[0]?.id ?? null);
  const providerName = candidates.find((p) => p.id === providerId)?.display_name ?? (choice.locked ? ownName : null) ?? '';

  // ---- member: a trainer session lists that trainer's trainees only, so a pick belongs to the list it came from
  const couples = type?.kind === 'couples_session';
  const trainerFilter = type?.kind === 'trainer_session' || couples ? providerId : null;
  const scope = `${trainerFilter ?? ''}${couples ? '|couples' : ''}`;
  // Ruling 5: a pick survives a type or provider change when the member still fits it; otherwise it is dropped and
  // the line says why until the next pick. A consultant meeting takes any member.
  const fits = (m: Member): boolean =>
    couples
      ? m.couple_id != null && m.assigned_trainer?.staff_id === providerId
      : type?.kind === 'trainer_session'
        ? m.assigned_trainer?.staff_id === providerId
        : true;
  const member = picked && (picked.scope === scope || fits(picked.member)) ? picked.member : null;
  const dropped = picked && !member ? picked.member : null;
  // One disable path (Task 3): an unlinked member cannot be picked for a couples session.
  const disabledReason = couples
    ? (m: Member) =>
        !m.bookable
          ? t('appointments.memberInactive')
          : m.couple_id === null
            ? tAbout(m.form_of_address, 'couples.notLinked')
            : null
    : undefined;

  // From the member page: pick that member once they have loaded and the type and provider are settled.
  const presetDone = useRef(false);
  useEffect(() => {
    if (presetDone.current || !preset.data || !type || !providerId) return;
    presetDone.current = true;
    if (preset.data.bookable && (!couples || preset.data.couple_id !== null)) setPicked({ member: preset.data, scope });
  }, [preset.data, type, providerId, scope, couples]);

  // ---- day and time
  const today = useMemo(() => todayLocal(), []);
  const initialDay = useMemo(() => safeDate(startsAt), [startsAt]);
  const [selected, setSelected] = useState<PlainDate | null>(initialDay);
  const [shown, setShown] = useState<PlainDate>(initialDay ?? today);
  const [time, setTime] = useState<string | null>(initialDay ? (startsAt ?? null) : null);
  const days = weekOf(shown);
  const { from, to } = rangeOf(days[0]!, days[6]!);

  const weekKey = (memberId: string | null) =>
    apptKeys.availability(branchId, role, providerId ?? '', type?.id ?? '', memberId, from, null);
  const availability = useQuery({
    queryKey: weekKey(member?.id ?? null),
    placeholderData: keepOtherWeek(weekKey(member?.id ?? null)),
    enabled: providerId !== null && type !== null && member !== null,
    queryFn: () =>
      api.availability(branchId, role, {
        provider_staff_id: providerId!,
        appointment_type_id: type!.id,
        from,
        to,
        member_id: member!.id,
      }),
    staleTime: 0,
  });
  const reasons = availability.data?.eligibility.reason_codes ?? [];

  // With member_id the server leaves out every time the member cannot fund. A manager may still book by override
  // (ruling 8), so for an unfunded member the manager picks from the provider's own free time and the override
  // follows from the booking's NO_CREDIT.
  const unfunded = role === 'manager' && reasons.some((r) => FUNDING.has(r));
  const providerOnly = useQuery({
    queryKey: weekKey(null),
    placeholderData: keepOtherWeek(weekKey(null)),
    enabled: unfunded && providerId !== null && type !== null,
    queryFn: () =>
      api.availability(branchId, role, { provider_staff_id: providerId!, appointment_type_id: type!.id, from, to }),
    staleTime: 0,
  });
  // A previous week's answer keeps the header and strip on screen while the next one loads; it is not this week's times.
  const loadingWeek = unfunded ? providerOnly.isPlaceholderData : availability.isPlaceholderData;
  const offered = loadingWeek ? undefined : unfunded ? providerOnly.data : availability.data;
  const refetch = () => Promise.all([availability.refetch(), unfunded ? providerOnly.refetch() : null]);

  const byDay = useMemo(
    () =>
      offered && type
        ? startsByDay(offered.free_windows, type.default_duration_minutes, Temporal.Now.instant())
        : new Map<string, { startsAt: string; state: 'draft' | 'published_locked' }[]>(),
    [offered, type],
  );

  // Open on the first day that has a time.
  useEffect(() => {
    if (selected || byDay.size === 0) return;
    const d = Temporal.PlainDate.from([...byDay.keys()].sort()[0]!);
    setSelected(d);
    setShown(d);
  }, [byDay, selected]);

  const starts = selected ? (byDay.get(selected.toString()) ?? []) : [];
  // A time that is not offered (any more) is not selected, whether it came from the gap or from before a refetch.
  const chosen = time !== null && starts.some((s) => s.startsAt === time) ? time : null;
  const marks = new Map<string, 'has' | 'none'>(days.map((d) => [d.toString(), byDay.has(d.toString()) ? 'has' : 'none']));
  const goWeek = (to: PlainDate) => {
    setShown(to);
    setSelected(null);
    setTime(null);
  };
  const prevShown = addDays(shown, -7);
  const nextShown = addDays(shown, 7);
  const dateText = useDateText();
  // The first free week (ruling 4): the same question as the one feeding the slots, over the next 30 days. A day that
  // came with the screen (the free time just tapped on the calendar) is the person's choice and is not second-guessed.
  const firstFree = useFirstFreeWeek({
    enabled: initialDay === null && availability.data !== undefined,
    params:
      providerId && type && member
        ? {
            provider_staff_id: providerId,
            appointment_type_id: type.id,
            ...(unfunded ? {} : { member_id: member.id }),
          }
        : null,
    durationMinutes: type?.default_duration_minutes ?? 60,
    armKey: `${providerId ?? ''}|${type?.id ?? ''}|${member?.id ?? ''}`,
    shownWeekStart: days[0]!,
    onJump: goWeek,
  });

  // ---- the member's sessions left for the chosen kind (plan 21): null where the viewer may not see that figure
  const kindCredit = member
    ? type?.kind === 'consultant_meeting'
      ? member.counselling_credit
      : couples
        ? member.couples_credit
        : type?.kind === 'trainer_session'
          ? member.credit
          : null
    : null;
  const leftText = kindCredit
    ? type?.kind === 'consultant_meeting'
      ? t('member.counsellingLeft', { n: kindCredit.available })
      : couples
        ? t('member.couplesLeft', { n: kindCredit.available })
        : t('appointments.workoutsLeft', { n: kindCredit.available })
    : null;
  const atZero = kindCredit !== null && kindCredit.available === 0;
  // A counselling meeting spends a counselling session: its funding refusals say so (plan 21), never "workout".
  const counsellingType = type?.kind === 'consultant_meeting';
  const fundingText = (e: unknown): string => {
    const code = typeof e === 'string' ? e : isApiProblem(e) ? e.code : null;
    if (counsellingType && code === 'NO_CREDIT') return t('booking.noCounselling');
    if (counsellingType && code === 'PACKAGE_EXPIRED') return t('booking.counsellingExpired');
    return errorText(e);
  };
  const needsConsultant = type?.kind === 'consultant_meeting' && member !== null && member.assigned_consultant === null;
  const [consultantOpen, setConsultantOpen] = useState(false);

  // ---- submit
  const [view, setView] = useState<Step>('none');
  const [otherAssigned, setOtherAssigned] = useState<string | null>(null);
  const [overlap, setOverlap] = useState<{ conflicts: OverlapConflict[]; token: string } | null>(null);
  const [extras, setExtras] = useState<Extras | null>(null);
  const [offerOverride, setOfferOverride] = useState(false);

  const base: BookBody | null =
    member && providerId && type && chosen
      ? { member_id: member.id, provider_staff_id: providerId, appointment_type_id: type.id, starts_at: chosen }
      : null;
  const baseKey = JSON.stringify(base);
  const active = extras && extras.key === baseKey ? extras : null;
  const withExtras = (ex: Extras | null): BookBody => ({
    ...base!,
    ...(ex?.overlap ? { overlap_confirmation: ex.overlap } : {}),
    ...(ex?.reason ? { credit_override: { reason: ex.reason } } : {}),
    ...(ex?.other ? { other_consultant_confirmed: true as const } : {}),
  });

  const { submit, pending, error, reset } = useSubmit<BookBody, Appointment>(async (body, m) => {
    try {
      return await api.book(branchId, body, role, m);
    } catch (e) {
      if (isApiProblem(e)) {
        if (SLOT_GONE.has(e.code)) {
          setTime(null);
          setView('none');
          setOverlap(null);
          setOfferOverride(false);
          await refetch().catch(() => undefined);
        } else if (e.code === OVERLAP && e.overlapConfirmation) {
          setOverlap({ conflicts: e.conflicts, token: e.overlapConfirmation });
          setView('overlap');
        } else if (e.code === OTHER_CONSULTANT) {
          setOtherAssigned(e.assignedConsultant?.display_name ?? null);
          setView('other');
        } else if (FUNDING.has(e.code) && role === 'manager') {
          setOfferOverride(true);
          setView((v) => (v === 'overlap' ? 'confirm' : v));
        }
      }
      throw e;
    }
  });

  const run = async (ex: Extras | null) => {
    if (!base) return;
    const done = await submit(withExtras(ex));
    if (!done) return;
    await invalidateBooking(qc);
    // Back to the timeline, on the day just booked.
    router.dismissTo({ pathname: '/(tabs)/appointments', params: { day: (selected ?? shown).toString() } });
    success(t('feedback.booked'), whenLines(done, { provider: true }));
  };

  const shownError = error && !(isApiProblem(error) && (error.code === OVERLAP || error.code === OTHER_CONSULTANT)) ? error : null;
  const banner = shownError ? <Banner kind="error" message={fundingText(shownError)} testID="book-error" /> : null;

  const closeAll = () => {
    reset();
    setView('none');
    setOverlap(null);
    setExtras(null);
    setOfferOverride(false);
    setOtherAssigned(null);
  };

  const summary =
    member && type && chosen
      ? t('appointments.bookSummaryStaff', {
          type: typeName(type),
          name: couples && member.partner ? `${member.display_name} + ${member.partner.display_name}` : member.display_name,
          trainer: providerName,
          day: dates.day(localDate(chosen)),
          time: `⁦${formatTime(chosen)}⁩`,
        })
      : '';

  return (
    <View style={styles.gap}>
      {view === 'none' ? banner : null}
      {typeList.length > 1 ? (
        <View style={styles.gap}>
          <Text>{t('appointments.chooseType')}</Text>
          <View style={styles.wrap}>
            {typeList.map((x) => (
              <Chip
                key={x.id}
                testID={`book-type-${x.id}`}
                label={typeName(x)}
                selected={x.id === type?.id}
                onPress={() => setPickedType(x.id)}
              />
            ))}
          </View>
        </View>
      ) : null}
      <ProviderPicker providers={candidates} providerId={providerId} onChange={setPickedProvider} locked={choice.locked} />

      {type && providerId ? (
        member ? (
          <View testID="member-picked" style={styles.picked}>
            <View style={styles.grow}>
              <Text>{couples && member.partner ? `${member.display_name} + ${member.partner.display_name}` : member.display_name}</Text>
              <Text>
                <Ltr>{member.phone_e164}</Ltr>
              </Text>
            </View>
            <Button
              title={t('appointments.memberChange')}
              variant="secondary"
              onPress={() => setPicked(null)}
              testID="member-change"
            />
          </View>
        ) : (
          <View style={styles.gap}>
            {dropped ? (
              <Text testID="booking-member-dropped">
                {tAbout(dropped.form_of_address, couples && dropped.couple_id == null ? 'booking.memberNotCouple' : 'booking.memberNotTrainee', {
                  name: dropped.display_name,
                })}
              </Text>
            ) : null}
            <Text>{t('appointments.chooseMember')}</Text>
            <MemberSearch
              trainerId={trainerFilter}
              onPick={(m) => setPicked({ member: m, scope })}
              {...(disabledReason ? { disabledReason } : {})}
            />
          </View>
        )
      ) : null}

      {leftText ? <Text testID="book-sessions-left">{leftText}</Text> : null}
      {needsConsultant ? (
        <View style={styles.gap}>
          <Banner kind="info" message={errorText('CONSULTANT_REQUIRED')} testID="book-consultant-required" />
          <Button
            title={t('booking.chooseConsultant')}
            variant="secondary"
            onPress={() => setConsultantOpen(true)}
            testID="book-choose-consultant"
          />
        </View>
      ) : null}
      {member && atZero && role !== 'manager' && !reasons.includes('NO_CREDIT') ? (
        <Banner kind="info" message={fundingText('NO_CREDIT')} testID="book-no-credit" />
      ) : null}
      {member
        ? reasons.map((code) => <Banner key={code} kind="info" message={fundingText(code)} testID="book-ineligible" />)
        : null}
      {availability.isError || providerOnly.isError ? (
        <Banner kind="error" message={errorText(availability.error ?? providerOnly.error)} />
      ) : null}
      {member && availability.data ? (
        <View style={styles.gap}>
          <Text>{t('appointments.chooseDay')}</Text>
          <PeriodHeader
            testID="week-header"
            title={dateText.week(days)}
            prevLabel={t('appointments.prevWeek')}
            nextLabel={t('appointments.nextWeek')}
            onPrev={
              weekOf(prevShown)[6]!.since(today).days >= 0
                ? () => {
                    firstFree.disarm();
                    goWeek(prevShown);
                  }
                : undefined
            }
            onNext={() => {
              firstFree.disarm();
              goWeek(nextShown);
            }}
          />
          {firstFree.jumped ? <Banner kind="info" message={t('booking.jumped')} testID="week-jumped" /> : null}
          {firstFree.noneSoon ? <Banner kind="info" message={t('booking.noneSoon')} testID="week-none-soon" /> : null}
          <WeekStrip
            days={days}
            selected={selected ?? days[0]!}
            onSelect={(d) => {
              firstFree.disarm();
              setSelected(d);
              setTime(null);
            }}
            marks={marks}
          />
          {selected ? (
            starts.length > 0 ? (
              <>
                <Text>{t('appointments.chooseTime')}</Text>
                <TimeChips starts={starts} selected={chosen ?? undefined} onSelect={setTime} showDraft />
              </>
            ) : (
              <Text variant="muted">{t('appointments.noTimes')}</Text>
            )
          ) : byDay.size === 0 && !loadingWeek ? (
            <Text variant="muted">{t('appointments.noTimes')}</Text>
          ) : null}
          {chosen ? <Button title={t('appointments.bookTitle')} onPress={() => setView('confirm')} testID="book-open" /> : null}
        </View>
      ) : null}

      <Sheet visible={view === 'confirm'} onClose={closeAll} title={t('appointments.bookTitle')} testID="book-sheet">
        <View style={styles.confirm}>
          {banner}
          <Text>{summary}</Text>
          <Button
            title={t('appointments.bookConfirm')}
            onPress={() => void run(active)}
            loading={pending}
            testID="book-confirm"
          />
          {role === 'manager' && (offerOverride || atZero) ? (
            <Button
              title={t(counsellingType ? 'appointments.overrideOfferCounselling' : 'appointments.overrideOffer')}
              variant="secondary"
              onPress={() => {
                reset();
                setView('override');
              }}
              testID="override-open"
            />
          ) : null}
        </View>
      </Sheet>
      {view === 'overlap' && overlap ? (
        <OverlapSheet
          conflicts={overlap.conflicts}
          pending={pending}
          banner={banner}
          onClose={closeAll}
          onConfirm={() => {
            const ex: Extras = { key: baseKey, overlap: overlap.token, reason: active?.reason, other: active?.other };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
      {view === 'other' && member ? (
        <OtherConsultantSheet
          member={member.display_name}
          assigned={otherAssigned || member.assigned_consultant?.display_name || ''}
          chosen={providerName}
          pending={pending}
          banner={banner}
          onClose={closeAll}
          onConfirm={() => {
            const ex: Extras = { key: baseKey, overlap: active?.overlap, reason: active?.reason, other: true };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
      {member && needsConsultant ? (
        <ConsultantSheet
          member={member}
          visible={consultantOpen}
          onClose={() => setConsultantOpen(false)}
          onDone={() => {
            setConsultantOpen(false);
            // The picked member is a copy: read the assignment (and version) the sheet just wrote.
            void api
              .member(branchId, member.id, role)
              .then((m) => setPicked({ member: m, scope }))
              .catch(() => undefined);
          }}
        />
      ) : null}
      {view === 'override' ? (
        <OverrideSheet
          counselling={counsellingType}
          pending={pending}
          banner={banner}
          onClose={() => {
            // Back to the confirm sheet without the override; a reason typed there is not kept.
            reset();
            setExtras((e) => (e ? { ...e, reason: undefined } : e));
            setView('confirm');
          }}
          onConfirm={(reason) => {
            const ex: Extras = { key: baseKey, overlap: active?.overlap, reason, other: active?.other };
            setExtras(ex);
            void run(ex);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  confirm: { gap: 16 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, gap: 2 },
});
