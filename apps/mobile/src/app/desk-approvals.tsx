import type { DeskRequestItem } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { isApiProblem, useErrorText } from '../auth/errors';
import { useIdempotentCall, useSingleFlight } from '../auth/useActions';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { formatWhen } from '../ui/formatWhen';
import { ListRow } from '../ui/ListRow';
import { Screen } from '../ui/Screen';
import { Text } from '../ui/Text';

const LRI = '⁦';
const PDI = '⁩';

/** D201. Receptionists and managers approve or decline members who could not receive a WhatsApp code. */
export default function DeskApprovals() {
  const api = useApi();
  const { t, lang } = useLocale();
  const errorText = useErrorText();
  const call = useIdempotentCall();
  const { run } = useSingleFlight();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const allowed = role === 'receptionist' || role === 'manager';
  const [error, setError] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['desk-requests', branchId, role],
    queryFn: () => api.listDeskRequests(branchId, role === 'manager' ? 'manager' : 'receptionist'),
    enabled: allowed,
  });

  if (!allowed || !role) return null;
  const actingRole = role === 'manager' ? 'manager' : 'receptionist';

  const act = (action: () => Promise<unknown>) =>
    run(async () => {
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(errorText(e));
        // Another desk got there first, or the member withdrew: the list is stale, so re-read it.
        const stale = isApiProblem(e) && (e.code === 'VERSION_CONFLICT' || e.code === 'DESK_REQUEST_CLOSED');
        if (!stale) return;
      }
      await list.refetch();
    });

  const confirm = (message: string, onConfirm: () => void) =>
    Alert.alert(message, undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.continue'), onPress: onConfirm },
    ]);

  const approve = (item: DeskRequestItem) => {
    if (!item.member && !item.staff) return;
    // Both ids go back exactly as listed: the function refuses the approval if either has changed since.
    const body = { member_id: item.member?.id ?? null, staff_id: item.staff?.id ?? null };
    confirm(t('desk.confirmApprove', { name: nameOf(item), reference: `${LRI}${item.reference}${PDI}` }), () =>
      void act(() =>
        call(`desk-approve:${item.id}:${item.version}`, (key) =>
          api.approveDeskRequest(branchId, item.id, body, actingRole, { idempotencyKey: key }),
        ),
      ),
    );
  };

  const nameOf = (item: DeskRequestItem): string => {
    const named = (n: string) => n.trim() || t('desk.noName');
    if (item.member && item.staff && item.member.display_name !== item.staff.display_name)
      return `${named(item.member.display_name)} / ${named(item.staff.display_name)}`;
    const one = item.member ?? item.staff;
    return one ? named(one.display_name) : t('desk.noMatch');
  };

  const decline = (item: DeskRequestItem) =>
    confirm(t('desk.confirmDecline'), () =>
      void act(() =>
        call(`desk-decline:${item.id}:${item.version}`, (key) =>
          api.declineDeskRequest(branchId, item.id, actingRole, { idempotencyKey: key }),
        ),
      ),
    );

  return (
    <Screen>
      <Text variant="title">{t('desk.title')}</Text>
      {error ? <Banner kind="error" message={error} /> : null}
      {list.isError ? <Banner kind="error" message={errorText(list.error)} /> : null}
      {list.data && list.data.items.length === 0 ? <Text variant="muted">{t('desk.empty')}</Text> : null}
      {list.data?.items.map((item) => (
        <View key={item.id} style={styles.item}>
          <ListRow
            title={nameOf(item)}
            subtitle={`${LRI}${item.reference}${PDI} · ${LRI}${item.phone_e164}${PDI} · ${LRI}${formatWhen(item.requested_at, lang)}${PDI}`}
          />
          {item.staff ? (
            <Text variant="muted" testID={`desk-staff-badge-${item.id}`}>
              {t('desk.staffBadge')}
            </Text>
          ) : null}
          <Button
            title={t('desk.approve')}
            onPress={() => approve(item)}
            disabled={!item.member && !item.staff}
            testID={`desk-approve-${item.id}`}
          />
          <Button
            title={t('desk.decline')}
            variant="secondary"
            onPress={() => decline(item)}
            testID={`desk-decline-${item.id}`}
          />
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { gap: 8 },
});
