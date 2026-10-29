import type { CardBody, CertificateBody, CertificateDeleteBody, CertificatePatchBody, StaffCard, VisibilityBody } from '@omni/api-contract';
import { useRef } from 'react';
import { useSubmit } from '../app/useSubmit';
import {
  addCertificate,
  patchCertificate,
  removeCertificate,
  saveCard,
  setVisibility,
  type ActingRole,
  type BridgeResult,
} from './api';

/**
 * The card writes (the phone's `useCardSave`), one `useSubmit` each so a press sends one write and a retry after a
 * network failure reuses its key. A `VERSION_CONFLICT` calls `onConflict` (the page re-reads the card) and still
 * answers the failure, so the form shows the message and keeps what was typed.
 */
export function useCardSave(branchId: string, staffId: string, role: ActingRole, onConflict: () => void) {
  const conflict = useRef(onConflict);
  conflict.current = onConflict;
  const guard = async <R,>(call: Promise<BridgeResult<R>>): Promise<BridgeResult<R>> => {
    const r = await call;
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') conflict.current();
    return r;
  };
  return {
    save: useSubmit<CardBody, StaffCard>((b, m) => guard(saveCard(branchId, staffId, b, role, m))),
    add: useSubmit<CertificateBody, { card: StaffCard }>((b, m) => guard(addCertificate(branchId, staffId, b, role, m))),
    patch: useSubmit<{ id: string; body: CertificatePatchBody }, StaffCard>((b, m) =>
      guard(patchCertificate(branchId, staffId, b.id, b.body, role, m)),
    ),
    remove: useSubmit<{ id: string; body: CertificateDeleteBody }, StaffCard>((b, m) =>
      guard(removeCertificate(branchId, staffId, b.id, b.body, role, m)),
    ),
    visibility: useSubmit<VisibilityBody, StaffCard>((b, m) => guard(setVisibility(branchId, staffId, b, role, m))),
  };
}

export type CardSave = ReturnType<typeof useCardSave>;
