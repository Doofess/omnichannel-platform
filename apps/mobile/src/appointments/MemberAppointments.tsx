import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { useBranchInfo } from '../branch/queries';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Screen } from '../ui/Screen';
import { Segmented } from '../ui/Segmented';
import { Text } from '../ui/Text';
import { AppointmentList } from './AppointmentList';
import { useOwnMember, type ListView } from './queries';

/** The member tab: workouts left, the way to book, and their appointments (rulings 2 and 13). */
export default function MemberAppointments() {
  const router = useRouter();
  const { t } = useLocale();
  const [view, setView] = useState<ListView>('upcoming');
  const member = useOwnMember().data;
  const whatsapp = useBranchInfo(pilotBranchId()).data?.whatsapp_url;
  const trainer = member?.assigned_trainer ?? null;
  return (
    <Screen>
      <Text variant="title">{t('tabs.appointments')}</Text>
      {member?.credit ? <Text>{t('appointments.workoutsLeft', { n: member.credit.available })}</Text> : null}
      {member?.couple_id != null && member.couples_credit ? (
        <Text>{t('member.couplesLeft', { n: member.couples_credit.available })}</Text>
      ) : null}
      {member && !member.bookable ? <Banner kind="info" message={t('appointments.rejoin')} /> : null}
      {member?.bookable && trainer ? (
        <Button
          title={t('appointments.bookWith', { trainer: trainer.display_name })}
          onPress={() => router.push('/(tabs)/appointments/book-self')}
          testID="book-self"
        />
      ) : null}
      {member?.bookable && !trainer ? (
        <>
          <Text>{t('appointments.noTrainer')}</Text>
          {typeof whatsapp === 'string' && whatsapp.startsWith('https://') ? (
            <Button
              title={t('appointments.messageBranch')}
              variant="secondary"
              onPress={() => void Linking.openURL(whatsapp).catch(() => {})}
              testID="message-branch"
            />
          ) : null}
        </>
      ) : null}
      <Segmented
        testID="appt-view"
        value={view}
        onChange={setView}
        options={[
          { value: 'upcoming', label: t('appointments.upcoming') },
          { value: 'history', label: t('appointments.history') },
        ]}
      />
      <AppointmentList view={view} viewer="member" />
    </Screen>
  );
}
