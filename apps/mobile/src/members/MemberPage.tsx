import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppointmentRow } from '../appointments/AppointmentRow';
import { DayHeading } from '../calendar/DayHeading';
import { useDateText } from '../calendar/dates';
import { groupByDay } from '../calendar/group';
import { useErrorText } from '../auth/errors';
import { useLocale } from '../i18n/LocaleProvider';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ListRow } from '../ui/ListRow';
import { Ltr } from '../ui/Ltr';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useMember, useMemberUpcoming } from './queries';
import { ReassignSheet } from './ReassignSheet';
import { ConsultantSheet } from './ConsultantSheet';
import { CoupleRequestRow } from './CoupleRequestRow';
import { PackagesSection } from './PackagesSection';
import { StandingSection } from './StandingSection';
import { UnlinkSheet } from './UnlinkSheet';

const APPOINTMENTS = '/(tabs)/appointments';

/** A staff member page (ruling 2): state, workouts left, trainer, partner, upcoming appointments, and booking. */
export function MemberPage({ id }: { id: string }) {
  const router = useRouter();
  const { t } = useLocale();
  const errorText = useErrorText();
  const { long } = useDateText();
  const { role } = useActingRole();
  const query = useMember(id);
  const upcoming = useMemberUpcoming(id);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [consultantOpen, setConsultantOpen] = useState(false);
  const member = query.data;
  const ownStaffId = useMyCard(pilotBranchId(), role === 'trainer' ? role : null).data?.staff_id ?? null;

  if (!member) {
    return (
      <Screen>{query.isError ? <Banner kind="error" message={errorText(query.error)} testID="member-error" /> : null}</Screen>
    );
  }

  const canReassign = role === 'consultant' || role === 'manager';
  const canSeeConsultant = role === 'receptionist' || canReassign;
  const consultant = member.assigned_consultant;
  const trainer = member.assigned_trainer;
  const request = member.open_couple_request;
  const rows = upcoming.data?.data ?? [];
  return (
    <Screen>
      <View testID="section-state" style={styles.gap}>
        <Text variant="title">{member.display_name}</Text>
        <Text>
          <Ltr>{member.phone_e164}</Ltr>
        </Text>
        {!member.active ? <Text>{t('appointments.memberInactive')}</Text> : null}
        {member.membership_expires_on ? (
          <Text>{t('member.expires', { date: long(member.membership_expires_on) })}</Text>
        ) : null}
      </View>

      <PackagesSection member={member} />

      <View testID="section-trainer" style={styles.gap}>
        <Text>{trainer ? t('member.trainer', { name: trainer.display_name }) : t('member.noTrainer')}</Text>
        {canReassign ? (
          <>
            <Button
              title={t('reassign.action')}
              variant="secondary"
              onPress={() => setReassignOpen(true)}
              testID="reassign-open"
            />
            <ReassignSheet
              member={member}
              visible={reassignOpen}
              onClose={() => setReassignOpen(false)}
              onDone={() => setReassignOpen(false)}
            />
          </>
        ) : null}
        {canSeeConsultant ? (
          <>
            <Text testID="member-consultant">
              {consultant ? t('member.consultant', { name: consultant.display_name }) : t('member.noConsultant')}
            </Text>
            <Button
              title={t('consultant.action')}
              variant="secondary"
              onPress={() => setConsultantOpen(true)}
              testID="consultant-open"
            />
            <ConsultantSheet
              member={member}
              visible={consultantOpen}
              onClose={() => setConsultantOpen(false)}
              onDone={() => setConsultantOpen(false)}
            />
          </>
        ) : null}
      </View>

      <View testID="section-partner" style={styles.gap}>
        {member.partner ? (
          <ListRow
            testID="member-partner"
            title={t('member.partner', { name: member.partner.display_name })}
            onPress={() => router.push(`${APPOINTMENTS}/member/${member.partner!.member_id}`)}
          />
        ) : request ? (
          <CoupleRequestRow member={member} request={request} />
        ) : (
          <Text variant="muted">{t('member.noPartner')}</Text>
        )}
        {canReassign && !member.partner && !request && trainer ? (
          <Button
            title={t('partner.link')}
            variant="secondary"
            onPress={() => router.push(`${APPOINTMENTS}/link/${member.id}`)}
            testID="partner-link"
          />
        ) : null}
        {canReassign && !member.partner && !request && !trainer ? <Text variant="muted">{t('partner.needTrainer')}</Text> : null}
        {canReassign && member.partner ? (
          <>
            <Button
              title={t('unlink.action')}
              variant="secondary"
              onPress={() => setUnlinkOpen(true)}
              testID="partner-unlink"
            />
            <UnlinkSheet
              member={member}
              visible={unlinkOpen}
              onClose={() => setUnlinkOpen(false)}
              onDone={() => setUnlinkOpen(false)}
            />
          </>
        ) : null}
      </View>

      <StandingSection member={member} />

      <View testID="section-upcoming" style={styles.gap}>
        <Text variant="title">{t('member.upcoming')}</Text>
        {upcoming.isError ? <Banner kind="error" message={errorText(upcoming.error)} /> : null}
        {upcoming.isSuccess && rows.length === 0 ? <Text variant="muted">{t('appointments.empty.upcoming')}</Text> : null}
        {groupByDay(rows).map((g) => (
          <View key={g.day.toString()} style={styles.gap}>
            <DayHeading day={g.day} />
            {g.items.map((a) => (
              <AppointmentRow key={a.id} appt={a} viewer="member" onPress={() => router.push(`${APPOINTMENTS}/${a.id}`)} />
            ))}
          </View>
        ))}
      </View>

      {member.bookable && (role !== 'trainer' || ownStaffId === trainer?.staff_id) ? (
        <Button
          title={t('appointments.bookTitle')}
          onPress={() => router.push({ pathname: `${APPOINTMENTS}/book`, params: { memberId: member.id } })}
          testID="member-book"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
});
