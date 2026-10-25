import type { ActingRole } from '@omni/api-client';
import type {
  CardBody,
  CertificateBody,
  CertificatePatchBody,
  CertificateDeleteBody,
  VisibilityBody,
  StaffCard,
} from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { isApiProblem } from '../auth/errors';
import { useIdempotentCall } from '../auth/useActions';
import { useApi } from '../session/api';

/**
 * The card writes. Each success puts the returned card in the card query (and the own-card query when it is the
 * caller's own) and marks the team list stale. A `VERSION_CONFLICT` refetches the card, so the form shows the new
 * version while keeping what was typed, and rethrows for the form to show the message.
 */
export function useCardSave(branchId: string, staffId: string, role: ActingRole | null) {
  const api = useApi();
  const qc = useQueryClient();
  const idempotent = useIdempotentCall();

  return useMemo(() => {
    const cardKey = ['card', branchId, staffId] as const;
    const myKey = ['my-card', branchId] as const;

    const accept = (card: StaffCard): StaffCard => {
      qc.setQueryData(cardKey, card);
      // The own-card cache is only replaced when it holds this very card; a manager editing someone else's must not.
      if ((qc.getQueryData(myKey) as StaffCard | null | undefined)?.staff_id === staffId) qc.setQueryData(myKey, card);
      void qc.invalidateQueries({ queryKey: ['team', branchId] });
      return card;
    };

    const run = async <T>(signature: string, call: (key: string) => Promise<T>, pick: (r: T) => StaffCard) => {
      try {
        return accept(pick(await idempotent(signature, call)));
      } catch (e) {
        if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
          await qc
            .fetchQuery({ queryKey: cardKey, queryFn: () => api.card(branchId, staffId, role!), staleTime: 0 })
            .catch(() => undefined);
          void qc.invalidateQueries({ queryKey: myKey });
        }
        throw e;
      }
    };
    const r = () => role!;

    return {
      saveCard: (body: CardBody) =>
        run(`save:${JSON.stringify(body)}`, (key) => api.saveCard(branchId, staffId, body, r(), { idempotencyKey: key }), (c) => c),
      addCertificate: (body: CertificateBody) =>
        run(
          `add:${JSON.stringify(body)}`,
          (key) => api.addCertificate(branchId, staffId, body, r(), { idempotencyKey: key }),
          (res) => res.card,
        ),
      patchCertificate: (certificateId: string, body: CertificatePatchBody) =>
        run(
          `patch:${certificateId}:${JSON.stringify(body)}`,
          (key) => api.patchCertificate(branchId, staffId, certificateId, body, r(), { idempotencyKey: key }),
          (c) => c,
        ),
      removeCertificate: (certificateId: string, body: CertificateDeleteBody) =>
        run(
          `remove:${certificateId}:${JSON.stringify(body)}`,
          (key) => api.removeCertificate(branchId, staffId, certificateId, body, r(), { idempotencyKey: key }),
          (c) => c,
        ),
      setVisibility: (body: VisibilityBody) =>
        run(
          `visibility:${JSON.stringify(body)}`,
          (key) => api.setVisibility(branchId, staffId, body, r(), { idempotencyKey: key }),
          (c) => c,
        ),
    };
  }, [api, qc, idempotent, branchId, staffId, role]);
}
