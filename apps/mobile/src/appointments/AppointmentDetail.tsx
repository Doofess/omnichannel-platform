import type { ColourKey } from '@omni/booking-domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useDateText } from '../calendar/dates';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Ltr } from '../ui/Ltr';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { CancelSheet } from './CancelSheet';
import { ColourBar } from './ColourBar';
import { ColourSheet } from './ColourSheet';
import { look, swatch } from './colour';
import { DurationSheet } from './DurationSheet';
import { apptKeys, invalidateBooking, useAppointment } from './queries';
import { formatRange, localDate } from './time';

/** One appointment, with only the actions the server allows for this viewer (ruling 11). */
export function AppointmentDetail({ id }: { id: string }) {
  const api = useApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const dates = useDateText();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const query = useAppointment(id);
  const appt = query.data;
  const [cancelOpen, setCancelOpen] = useState(false);
  const [durationOpen, setDurationOpen] = useState(false);
  const [colourOpen, setColourOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const allowed = appt?.allowed_actions ?? [];
  const contact = useQuery({
    queryKey: [...apptKeys.one(branchId, id, role), 'contact'],
    enabled: role !== null && allowed.includes('contact'),
    queryFn: () => api.appointmentContact(branchId, id, role!),
  });

  // What "default" gives in the colour sheet: the colour shown now unless the viewer's own pick is on this appointment, in
  // which case the type colour (or kind default) comes from the cached list of the viewer's type colours.
  const ownPick = appt?.colour.source === 'appointment';
  const typeColours = useQuery({
    queryKey: ['my-colours'],
    enabled: colourOpen && ownPick,
    queryFn: () => api.myColours(),
  });
  const inherited: ColourKey | undefined = !appt
    ? undefined
    : ownPick
      ? typeColours.data?.types.find((x) => x.appointment_type_id === appt.type.id)?.colour.key
      : appt.colour.key;

  const openUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      setActionError('unexpected');
      return false;
    }
  };

  const remind = async (memberId?: string) => {
    if (!role) return;
    setActionError(null);
    setChoosing(false);
    try {
      const r = await api.preparedReminder(branchId, id, role, { language: lang, ...(memberId ? { member_id: memberId } : {}) });
      if (await openUrl(r.whatsapp_url)) setOpened(true);
    } catch (e) {
      setActionError(e);
    }
  };

  // Personal colour (D246): applies on tap, no feedback window; lists and Home re-read it too.
  const pickColour = async (key: ColourKey | null) => {
    setColourOpen(false);
    setActionError(null);
    try {
      await api.setAppointmentColour(id, key);
    } catch (e) {
      setActionError(e);
    }
    await invalidateBooking(queryClient);
  };

  const gone = query.isError && isApiProblem(query.error) && query.error.code === 'NOT_FOUND';
  const staff = role !== null && role !== 'member';

  if (!appt) {
    return (
      <Screen>
        {gone ? <Text testID="appt-gone">{t('inbox.gone')}</Text> : null}
        {query.isError && !gone ? <Banner kind="error" message={errorText(query.error)} /> : null}
      </Screen>
    );
  }

  const typeName = lang === 'en' ? (appt.type.name_en ?? appt.type.name_he) : appt.type.name_he;
  const couple = appt.partner_member_id !== null;
  // Hand-off (D136): a trainer or manager, a workout session (trainer provider) and move allowed. Never a receptionist.
  const handoff =
    (role === 'trainer' || role === 'manager') && appt.provider.kind === 'trainer' && allowed.includes('move');
  const credit = appt.credit;
  const counselling = appt.provider.kind === 'consultant';
  const creditLine = credit
    ? credit.returned
      ? t(counselling ? 'appointments.credit.returnedCounselling' : 'appointments.credit.returned')
      : credit.source === 'manager_override'
        ? t(counselling ? 'appointments.credit.overrideCounselling' : 'appointments.credit.override')
        : t('appointments.credit.package')
    : null;

  const { cancelled, bar } = look(colors, appt);

  return (
    <Screen>
      <View style={styles.head}>
        <ColourBar color={bar} cancelled={cancelled} />
        <View style={styles.headText}>
          <Text variant="title" style={cancelled ? styles.struck : undefined}>
            {typeName}
          </Text>
          <Text>{dates.day(localDate(appt.starts_at))}</Text>
          <Text>
            <Ltr>{formatRange(appt.starts_at, appt.ends_at)}</Ltr>
          </Text>
        </View>
      </View>
      {cancelled ? null : (
        <>
          <Pressable
            testID="colour-open"
            accessibilityRole="button"
            accessibilityLabel={`${t('colour.row')}: ${t(`colour.name.${appt.colour.key}`)}`}
            onPress={() => setColourOpen(true)}
            style={styles.colourRow}
          >
            <View style={[styles.colourDot, { backgroundColor: swatch(colors, appt.colour.key) }]} />
            <Text>{t('colour.row')}</Text>
            <Text variant="muted">{t(`colour.name.${appt.colour.key}`)}</Text>
          </Pressable>
          <ColourSheet
            visible={colourOpen}
            current={appt.colour}
            inherited={inherited}
            onPick={(k) => void pickColour(k)}
            onClose={() => setColourOpen(false)}
          />
        </>
      )}
      {cancelled ? <Text testID="appt-cancelled">{t('appointments.cancelled')}</Text> : null}
      {appt.history ? <Text>{t('appointments.historyTag')}</Text> : null}
      {appt.provider.display_name ? <Text>{t('appointments.with', { name: appt.provider.display_name })}</Text> : null}
      {staff ? (
        <>
          <View style={styles.names}>
            <Pressable
              testID="appt-member-link"
              accessibilityRole="link"
              onPress={() => router.push(`/(tabs)/appointments/member/${appt.member.id}`)}
            >
              <Text style={styles.link}>{appt.member.display_name}</Text>
            </Pressable>
            {appt.partner_member_id ? (
              <>
                <Text>+</Text>
                <Pressable
                  testID="appt-partner-link"
                  accessibilityRole="link"
                  onPress={() => router.push(`/(tabs)/appointments/member/${appt.partner_member_id}`)}
                >
                  <Text style={styles.link}>{appt.partner_display_name}</Text>
                </Pressable>
              </>
            ) : null}
          </View>
          {creditLine ? <Text testID="appt-credit">{creditLine}</Text> : null}
          {credit?.package_expired_now ? <Text>{t('appointments.credit.expired')}</Text> : null}
          {appt.outside_branch_hours ? <Text>{t('appointments.outsideHours')}</Text> : null}
          {appt.cancel_reason ? <Text>{t('appointments.reasonLine', { reason: appt.cancel_reason })}</Text> : null}
        </>
      ) : null}

      {actionError ? <Banner kind="error" message={errorText(actionError)} testID="appt-error" /> : null}

      {allowed.includes('contact') && contact.data ? (
        <Button
          title={contact.data.destination === 'branch' ? t('appointments.messageBranch') : t('appointments.messageTrainer')}
          variant="secondary"
          onPress={() => void openUrl(contact.data.whatsapp_url)}
          testID="contact-open"
        />
      ) : null}

      {allowed.includes('prepared_reminder') ? (
        <>
          <Button
            title={t('appointments.reminder')}
            variant="secondary"
            onPress={() => (couple ? setChoosing(true) : void remind())}
            testID="reminder-open"
          />
          {choosing && appt.partner_member_id ? (
            <View style={styles.choose}>
              <Text>{t('appointments.reminderWho')}</Text>
              <Button
                title={appt.member.display_name ?? ''}
                variant="secondary"
                onPress={() => void remind(appt.member.id)}
                testID="reminder-member"
              />
              <Button
                title={appt.partner_display_name ?? ''}
                variant="secondary"
                onPress={() => void remind(appt.partner_member_id!)}
                testID="reminder-partner"
              />
            </View>
          ) : null}
          {opened ? <Text testID="reminder-note">{t('appointments.reminderOpened')}</Text> : null}
        </>
      ) : null}

      {allowed.includes('move') ? (
        <Button
          title={t('appointments.moveAction')}
          variant="secondary"
          onPress={() => router.push(`/(tabs)/appointments/move/${appt.id}`)}
          testID="move-open"
        />
      ) : null}

      {handoff ? (
        <Button
          title={t('handoff.action')}
          variant="secondary"
          onPress={() => router.push(`/(tabs)/appointments/handoff/${appt.id}`)}
          testID="handoff-open"
        />
      ) : null}

      {allowed.includes('duration') ? (
        <>
          <Button
            title={t('duration.action')}
            variant="secondary"
            onPress={() => setDurationOpen(true)}
            testID="duration-open"
          />
          {durationOpen ? (
            <DurationSheet
              appt={appt}
              visible
              onClose={() => setDurationOpen(false)}
              onDone={() => setDurationOpen(false)}
            />
          ) : null}
        </>
      ) : null}

      {allowed.includes('cancel') ? (
        <>
          <Button
            title={t('appointments.cancelAction')}
            variant="danger"
            onPress={() => setCancelOpen(true)}
            testID="cancel-open"
          />
          <CancelSheet
            appt={appt}
            visible={cancelOpen}
            onClose={() => setCancelOpen(false)}
            onDone={() => setCancelOpen(false)}
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', gap: 12 },
  struck: { textDecorationLine: 'line-through' },
  headText: { flex: 1, gap: 2 },
  choose: { gap: 8 },
  colourRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  colourDot: { width: 20, height: 20, borderRadius: 10 },
  names: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  link: { textDecorationLine: 'underline' },
});
