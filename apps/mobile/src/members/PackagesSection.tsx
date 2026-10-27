import type { Member, Package } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDateText } from '../calendar/dates';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Text } from '../ui/Text';
import { AddPackageSheet, type AddKind } from './AddPackageSheet';
import { ExtendExpirySheet } from './ExtendExpirySheet';

const KINDS: readonly AddKind[] = ['personal', 'couples', 'counselling'];

/** The package list of a member: a package is `used` of `count`, with its expiry date in words. */
function usePackages(member: Member, enabled: boolean) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  // Under the `members` prefix, so every member write refreshes it.
  return useQuery({
    queryKey: ['members', 'packages', branchId, member.id, role],
    enabled: enabled && role !== null,
    queryFn: () => api.listPackages(branchId, member.id, role!),
    staleTime: 60_000,
  });
}

/**
 * The member's packages, one block per kind the viewer may see (plan 21, ruling 4): the member projection leaves a
 * kind's credit null when the viewer may not read it (receptionists see counselling only, trainers no counselling).
 * "Add a package" follows ruling 5; "Extend expiry" is for managers.
 */
export function PackagesSection({ member }: { member: Member }) {
  const { t } = useLocale();
  const { long } = useDateText();
  const { role } = useActingRole();
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [extending, setExtending] = useState<Package | null>(null);
  const credits = { personal: member.credit, couples: member.couples_credit, counselling: member.counselling_credit };
  const shown = KINDS.filter((k) => credits[k] !== null);
  const packages = usePackages(member, shown.length > 0);
  if (shown.length === 0) return null;

  const canAdd = (k: AddKind) =>
    k === 'counselling'
      ? role === 'receptionist' || role === 'consultant' || role === 'manager'
      : k === 'personal' && (role === 'consultant' || role === 'manager');

  return (
    <View testID="section-credit" style={styles.gap}>
      {shown.map((k) => {
        const credit = credits[k]!;
        const rows = (packages.data ?? []).filter((p) => p.kind === k);
        return (
          <Card key={k} testID={`package-block-${k}`}>
            <View style={styles.gap}>
              <Text variant="title">{t(`package.kind.${k}`)}</Text>
              <Text>{t('packages.left', { n: credit.available })}</Text>
              {credit.expired_unused > 0 ? <Text variant="muted">{t('packages.expiredUnused', { n: credit.expired_unused })}</Text> : null}
              {packages.isSuccess && rows.length === 0 ? <Text variant="muted">{t('packages.empty')}</Text> : null}
              {rows.map((p) => (
                <View key={p.id} testID={`package-row-${p.id}`} style={styles.gap}>
                  <Text>
                    {p.expires_on
                      ? t('packages.row', { used: p.used, count: p.count, date: long(p.expires_on) })
                      : t('packages.rowNoExpiry', { used: p.used, count: p.count })}
                  </Text>
                  {p.expired_now ? <Text variant="danger">{t('packages.expiredTag')}</Text> : null}
                  {role === 'manager' && p.expires_on ? (
                    <Button
                      title={t('packages.extend')}
                      variant="secondary"
                      onPress={() => setExtending(p)}
                      testID={`package-extend-${p.id}`}
                    />
                  ) : null}
                </View>
              ))}
              {canAdd(k) ? (
                <Button title={t('packages.add')} variant="secondary" onPress={() => setAdding(k)} testID={`package-add-${k}`} />
              ) : null}
            </View>
          </Card>
        );
      })}
      {adding ? (
        <AddPackageSheet
          key={adding}
          member={member}
          kind={adding}
          visible
          onClose={() => setAdding(null)}
          onDone={() => setAdding(null)}
        />
      ) : null}
      {extending ? (
        <ExtendExpirySheet
          key={extending.id}
          memberId={member.id}
          pkg={extending}
          visible
          onClose={() => setExtending(null)}
          onDone={() => setExtending(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
});
