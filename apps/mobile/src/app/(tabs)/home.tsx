import { useRouter } from 'expo-router';
import { DeskToday } from '../../appointments/DeskToday';
import { NextAppointmentCard } from '../../appointments/NextAppointmentCard';
import { useNextAppointment, useOwnMember } from '../../appointments/queries';
import { useErrorText } from '../../auth/errors';
import { CoupleRequestCards } from '../../home/CoupleRequestCard';
import { useLocale } from '../../i18n/LocaleProvider';
import { useActingRole } from '../../session/SessionProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

/** The member's, trainer's or consultant's next appointment, or a line saying there is none (ruling 13). */
function Next() {
  const { t } = useLocale();
  const errorText = useErrorText();
  const next = useNextAppointment();
  if (next.isError) return <Banner kind="error" message={errorText(next.error)} />;
  if (next.data) return <NextAppointmentCard appt={next.data} />;
  if (next.data === null) return <Text variant="muted">{t('appointments.empty.upcoming')}</Text>;
  return null;
}

function WorkoutsLeft() {
  const { t } = useLocale();
  const member = useOwnMember().data;
  return (
    <>
      {member?.credit ? <Text>{t('appointments.workoutsLeft', { n: member.credit.available })}</Text> : null}
      {member?.couple_id != null && member.couples_credit ? (
        <Text>{t('member.couplesLeft', { n: member.couples_credit.available })}</Text>
      ) : null}
      {member?.counselling_credit && (member.counselling_credit.available > 0 || member.counselling_credit.expired_unused > 0) ? (
        <Text testID="home-counselling-left">{t('member.counsellingLeft', { n: member.counselling_credit.available })}</Text>
      ) : null}
    </>
  );
}

/** Home: a next-appointment card for members, trainers and consultants; the desk link for reception and managers. */
export default function Home() {
  const { t } = useLocale();
  const { role } = useActingRole();
  const router = useRouter();
  const desk = role === 'receptionist' || role === 'manager';
  return (
    <Screen>
      <Text variant="title">{t('tabs.home')}</Text>
      {role === 'member' ? <CoupleRequestCards /> : null}
      {role === 'member' || role === 'trainer' || role === 'consultant' ? <Next /> : null}
      {role === 'member' ? <WorkoutsLeft /> : null}
      {desk ? <DeskToday /> : null}
      {desk ? (
        <Button
          title={t('desk.open')}
          variant="secondary"
          onPress={() => router.push('/desk-approvals')}
          testID="desk-approvals-link"
        />
      ) : null}
    </Screen>
  );
}
