import type { ActingRole } from '@omni/api-client';
import type { AppointmentType, Provider } from '@omni/api-contract';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { pilotBranchId } from '../env';
import { useLocale } from '../i18n/LocaleProvider';
import { useApi } from '../session/api';
import { Chip } from '../ui/Chip';
import { apptKeys } from './queries';

const storageKey = (role: ActingRole) => `calendar-provider:${role}`;
const STALE = 60_000;

export type ProviderKind = 'trainer' | 'consultant';

/** The first enabled non-couples type of a provider's kind, by Hebrew name (ruling 4). */
export function providerDefaultType(types: readonly AppointmentType[], kind: ProviderKind): AppointmentType | undefined {
  const wanted = kind === 'trainer' ? 'trainer_session' : 'consultant_meeting';
  return types
    .filter((x) => x.enabled && x.kind === wanted)
    .sort((a, b) => (a.name_he < b.name_he ? -1 : a.name_he > b.name_he ? 1 : 0))[0];
}

const hasProfile = (p: Provider, kind: ProviderKind) => p.provider_profiles.some((x) => x.kind === kind && x.enabled);

/** Which kind of provider the chosen one is for the acting role, which decides the type that free time is read for. */
export function providerKindFor(role: ActingRole, provider: Provider | undefined, ownStaffId: string | null): ProviderKind {
  if (role === 'trainer') return 'trainer';
  if (role === 'receptionist') return 'consultant';
  if (role === 'consultant') return provider?.id === ownStaffId ? 'consultant' : 'trainer';
  return provider && !hasProfile(provider, 'trainer') && hasProfile(provider, 'consultant') ? 'consultant' : 'trainer';
}

/**
 * Whose calendar the staff screen shows (ruling 5). A trainer is locked to themselves; a consultant sees themselves
 * and the trainers; a receptionist the consultants; a manager everyone. The last choice is kept per role.
 */
export function useProviderChoice(
  role: ActingRole | null,
  ownStaffId: string | null,
  // The booking form chooses among every consultant (plan 21, ruling 3); the calendar keeps a consultant to themselves and the trainers.
  allConsultants = false,
): { providers: Provider[]; providerId: string | null; setProviderId: (id: string) => void; locked: boolean } {
  const api = useApi();
  const branchId = pilotBranchId();
  const locked = role === 'trainer';
  const kind = role === 'receptionist' ? 'consultant' : undefined;

  const list = useQuery({
    queryKey: apptKeys.providers(branchId, role, kind ? `kind:${kind}` : 'all'),
    enabled: role !== null && !locked,
    queryFn: () => api.providers(branchId, role!, kind ? { kind } : undefined),
    staleTime: STALE,
  });

  // The stored id belongs to the role it was read for, so a role switch never shows the previous role's choice.
  const [stored, setStored] = useState<{ role: ActingRole; id: string | null } | null>(null);
  useEffect(() => {
    if (role === null || locked) return;
    let alive = true;
    AsyncStorage.getItem(storageKey(role))
      .then((id) => alive && setStored({ role, id }))
      .catch(() => alive && setStored({ role, id: null }));
    return () => {
      alive = false;
    };
  }, [role, locked]);

  const providers = useMemo(() => {
    const all = list.data ?? [];
    return role === 'consultant' && !allConsultants ? all.filter((p) => p.id === ownStaffId || hasProfile(p, 'trainer')) : all;
  }, [list.data, role, ownStaffId, allConsultants]);

  const setProviderId = useCallback(
    (id: string) => {
      if (role === null) return;
      setStored({ role, id });
      void AsyncStorage.setItem(storageKey(role), id).catch(() => {});
    },
    [role],
  );

  let providerId: string | null = null;
  if (locked) providerId = ownStaffId;
  else if (role !== null && stored?.role === role && list.data) {
    const listed = (id: string | null | undefined) => id != null && providers.some((p) => p.id === id);
    providerId = listed(stored.id) ? stored.id : listed(ownStaffId) ? ownStaffId : (providers[0]?.id ?? null);
  }
  return { providers, providerId, setProviderId, locked };
}

/** A row of provider chips; nothing for a locked role. */
export function ProviderPicker({
  providers,
  providerId,
  onChange,
  locked,
}: {
  providers: readonly Provider[];
  providerId: string | null;
  onChange: (id: string) => void;
  locked: boolean;
}) {
  const { t } = useLocale();
  if (locked || providers.length === 0) return null;
  return (
    <ScrollView
      testID="provider-picker"
      horizontal
      style={styles.scroll}
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={t('appointments.providerPicker')}
      contentContainerStyle={styles.row}
    >
      {providers.map((p) => (
        <Chip
          key={p.id}
          testID={`provider-${p.id}`}
          label={p.display_name}
          selected={p.id === providerId}
          onPress={() => onChange(p.id)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ scroll: { flexGrow: 0 }, row: { gap: 8 } });
