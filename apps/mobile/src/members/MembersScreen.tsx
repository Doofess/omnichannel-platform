import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { MemberSearch } from '../appointments/MemberSearch';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useActingRole } from '../session/SessionProvider';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';

/**
 * The members search (ruling 1). A trainer's list opens narrowed to their own trainees, with a switch to search
 * everyone; every other staff role searches everyone. Picking a member opens the member page.
 */
export function MembersScreen() {
  const router = useRouter();
  const { t } = useLocale();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const own = useMyCard(branchId, role === 'trainer' ? role : null).data?.staff_id ?? null;
  const [all, setAll] = useState(false);
  const trainerId = role === 'trainer' && !all ? own : null;
  return (
    <Screen>
      {role === 'trainer' ? (
        <View style={styles.row}>
          <Text style={styles.grow}>{t('members.allMembers')}</Text>
          <Switch
            testID="members-all"
            value={all}
            onValueChange={setAll}
            accessibilityLabel={t('members.allMembers')}
          />
        </View>
      ) : null}
      {trainerId !== null || all || role !== 'trainer' ? (
        <MemberSearch
          trainerId={trainerId}
          disabledReason={() => null}
          onPick={(m) => router.push(`/(tabs)/appointments/member/${m.id}`)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
});
