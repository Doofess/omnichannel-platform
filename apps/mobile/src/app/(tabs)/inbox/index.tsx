import type { Notification } from '@omni/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { NavigationContext } from 'expo-router/react-navigation';
import { useContext, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useErrorText } from '../../../auth/errors';
import { pilotBranchId } from '../../../env';
import { useLocale } from '../../../i18n/LocaleProvider';
import { useApi } from '../../../session/api';
import { useActingRole } from '../../../session/SessionProvider';
import { useTheme } from '../../../theme/ThemeProvider';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { Screen } from '../../../ui/Screen';
import { Text } from '../../../ui/Text';
import { formatWhen } from '../../../ui/formatWhen';

/** S-05. The in-app inbox, newest first, with unread items marked in words as well as by style. */
export default function Inbox() {
  const api = useApi();
  const router = useRouter();
  const { t, lang } = useLocale();
  const { colors } = useTheme();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();

  const list = useInfiniteQuery({
    queryKey: ['inbox', branchId, role],
    enabled: role !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.notifications(branchId, role!, { limit: '30', ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => (last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined),
  });

  // The list is current whenever the tab is shown again, and on a pull down (it used to stay as first loaded).
  const nav = useContext(NavigationContext);
  const { refetch } = list;
  useEffect(() => nav?.addListener('focus', () => void refetch({ cancelRefetch: false })), [nav, refetch]);
  const [pulling, setPulling] = useState(false);
  const pull = () => {
    setPulling(true);
    void refetch().finally(() => setPulling(false));
  };

  const items: Notification[] = (list.data?.pages.flatMap((p) => p.data) ?? [])
    .slice()
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  return (
    <Screen onRefresh={pull} refreshing={pulling}>
      <Text variant="title">{t('inbox.title')}</Text>
      {list.isError ? <Banner kind="error" message={errorText(list.error)} /> : null}
      {list.isSuccess && items.length === 0 ? <Text variant="muted">{t('inbox.empty')}</Text> : null}
      {items.map((n) => {
        const unread = n.read_at === null;
        return (
          <Pressable
            key={n.id}
            testID={`inbox-item-${n.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${unread ? `${t('inbox.unread')}. ` : ''}${n.title}. ${n.body}`}
            onPress={() => router.push(`/inbox/${n.id}`)}
            style={[
              styles.row,
              { backgroundColor: colors.surface, borderColor: unread ? colors.text : colors.border },
            ]}
          >
            <View style={styles.head}>
              <Text style={unread ? styles.bold : undefined}>{n.title}</Text>
              {unread ? (
                <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                  <Text style={[styles.badgeText, { color: colors.onAccent }]}>{t('inbox.unread')}</Text>
                </View>
              ) : null}
            </View>
            <Text variant="muted">{n.body}</Text>
            <Text variant="muted">
              {formatWhen(n.created_at, lang)}
            </Text>
          </Pressable>
        );
      })}
      {list.hasNextPage ? (
        <Button
          title={t('inbox.loadMore')}
          variant="secondary"
          loading={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="inbox-load-more"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 4 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  bold: { fontWeight: '700', flexShrink: 1 },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 12, lineHeight: 18, fontWeight: '700' },
});
