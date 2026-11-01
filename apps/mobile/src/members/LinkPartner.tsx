import type { LinkCoupleBody, Member } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { MemberSearch } from '../appointments/MemberSearch';
import { useSubmit } from '../appointments/useSubmit';
import { isApiProblem, useErrorText } from '../auth/errors';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useFeedback } from '../ui/Feedback';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Screen } from '../ui/Screen';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { invalidateMembers, memberKeys, useMember } from './queries';

/**
 * Link this member with a partner (ruling 4, D224): the search is narrowed to the member's own trainer, and the member
 * themself, members already in a couple and inactive members are listed but cannot be picked. The confirm sheet names
 * both. A VERSION_CONFLICT refetches both members and keeps the pick; the next press sends the new versions.
 */
export function LinkPartner({ memberId }: { memberId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const { t, tAbout } = useLocale();
  const { success } = useFeedback();
  const errorText = useErrorText();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const member = useMember(memberId).data;
  const [picked, setPicked] = useState<Member | null>(null);
  const [open, setOpen] = useState(false);

  const { submit, pending, error, reset } = useSubmit<LinkCoupleBody, unknown>(async (body, m) => {
    try {
      return await api.linkCouple(branchId, body, role!, m);
    } catch (e) {
      if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
        const fetchOne = (id: string) =>
          qc
            .fetchQuery({
              queryKey: memberKeys.one(branchId, id, role),
              queryFn: () => api.member(branchId, id, role!),
              staleTime: 0,
            })
            .catch(() => undefined);
        const [, fresh] = await Promise.all([fetchOne(memberId), fetchOne(body.member_ids[1])]);
        if (fresh) setPicked(fresh);
      }
      throw e;
    }
  });

  const trainerId = member?.assigned_trainer?.staff_id ?? null;
  if (!member) return <Screen>{null}</Screen>;
  if (!trainerId) {
    return (
      <Screen>
        <Text>{t('partner.needTrainer')}</Text>
      </Screen>
    );
  }

  const reasonOf = (m: Member): string | null => {
    if (m.id === member.id) return tAbout(m.form_of_address, 'partner.self');
    if (m.couple_id) return tAbout(m.form_of_address, 'partner.linked');
    if (!m.active) return t('appointments.memberInactive');
    return null;
  };
  const confirm = async () => {
    if (!picked || !role) return;
    const done = await submit({
      member_ids: [member.id, picked.id],
      expected_member_versions: [member.version, picked.version],
    });
    if (!done) return;
    await invalidateMembers(qc);
    setOpen(false);
    router.back();
    success(t('feedback.linked', { a: member.display_name, b: picked.display_name }));
  };
  const close = () => {
    reset();
    setOpen(false);
  };

  return (
    <Screen>
      <Text variant="title">{member.display_name}</Text>
      <Text>{t('partner.choose')}</Text>
      <Text variant="muted">{t('partner.sameTrainer')}</Text>
      <MemberSearch
        trainerId={trainerId}
        selectedId={picked?.id}
        disabledReason={reasonOf}
        onPick={(m) => {
          setPicked(m);
          setOpen(true);
        }}
      />
      <Sheet visible={open && picked !== null} onClose={close} title={t('partner.link')} testID="link-sheet">
        {error ? <Banner kind="error" message={errorText(error)} testID="link-error" /> : null}
        {picked ? <Text style={styles.bold}>{t('partner.summary', { a: member.display_name, b: picked.display_name })}</Text> : null}
        <Button title={t('partner.confirm')} onPress={() => void confirm()} loading={pending} testID="link-confirm" />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  bold: { fontWeight: '700' },
});
