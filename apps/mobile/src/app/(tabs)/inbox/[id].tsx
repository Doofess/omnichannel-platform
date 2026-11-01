import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { isApiProblem, useErrorText } from '../../../auth/errors';
import { pilotBranchId } from '../../../env';
import { useLocale } from '../../../i18n/LocaleProvider';
import { newIdempotencyKey, useApi } from '../../../session/api';
import { useActingRole } from '../../../session/SessionProvider';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { formatWhen } from '../../../ui/formatWhen';
import { Screen } from '../../../ui/Screen';
import { Text } from '../../../ui/Text';

/** One notification. Opening an unread one marks it read, once. */
export default function InboxItem() {
  const api = useApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t, lang } = useLocale();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const { id } = useLocalSearchParams<{ id: string }>();
  const marked = useRef<string | null>(null);

  const item = useQuery({
    queryKey: ['inbox-item', branchId, role, id],
    enabled: role !== null && !!id,
    retry: false,
    queryFn: () => api.notification(branchId, role!, id),
  });

  const unread = item.data ? item.data.read_at === null : false;
  useEffect(() => {
    if (!unread || !role || !id || marked.current === id) return;
    marked.current = id;
    void api
      .markNotificationRead(branchId, role, id, { idempotencyKey: newIdempotencyKey() })
      .then(() => queryClient.invalidateQueries({ queryKey: ['inbox', branchId, role] }))
      .then(() => queryClient.invalidateQueries({ queryKey: ['inbox-item', branchId, role, id] }))
      .catch(() => {
        // Still unread on the server; the list keeps showing it as unread until the next open.
      });
  }, [unread, role, id, api, branchId, queryClient]);

  const kind = item.data?.target.kind;
  const isMember = role === 'member';
  const openMember = async () => {
    const target = item.data?.target;
    if (!target || !role) return;
    if (target.kind === 'member') return router.push(`/(tabs)/appointments/member/${target.id}` as never);
    // A couple notice for staff: the page of the first partner.
    const couple = await api.couple(branchId, target.id, role).catch(() => null);
    if (couple) router.push(`/(tabs)/appointments/member/${couple.member_a.member_id}` as never);
  };
  const gone = item.isError && isApiProblem(item.error) && item.error.code === 'NOT_FOUND';
  return (
    <Screen>
      <Button title={t('common.back')} variant="secondary" onPress={() => router.back()} testID="inbox-back" />
      {gone ? <Text testID="inbox-gone">{t('inbox.gone')}</Text> : null}
      {item.isError && !gone ? <Banner kind="error" message={errorText(item.error)} /> : null}
      {item.data ? (
        <>
          <Text variant="title">{item.data.title}</Text>
          <Text>{item.data.body}</Text>
          <Text variant="muted">{formatWhen(item.data.created_at, lang)}</Text>
          {item.data.target.kind === 'appointment' ? (
            <Button
              title={t('appointments.openFromInbox')}
              onPress={() => router.push(`/(tabs)/appointments/${item.data.target.id}` as never, { withAnchor: true })}
              testID="inbox-open-appointment"
            />
          ) : null}
          {isMember && (kind === 'couple_request' || kind === 'couple') ? (
            <Button title={t('inbox.openHome')} onPress={() => router.push('/(tabs)/home')} testID="inbox-open-home" />
          ) : null}
          {!isMember && (kind === 'member' || kind === 'couple') ? (
            <Button title={t('inbox.openMember')} onPress={() => void openMember()} testID="inbox-open-member" />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
