import { useCallback, useEffect, useRef, useState } from 'react';
import { importShortCode, type ImportApprovalBody, type ImportBatch } from '@omni/api-contract';
import type { StaffRole } from '../app/actingRole';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { useConflictBlock } from '../members/useConflictBlock';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { approveImport, importBatch, importBatches } from './api';
import './branch.css';

const APPROVAL_VALID_MS = 7 * 24 * 3600 * 1000;

/**
 * The approve-only window for a validated member import (spec 3). A manager sees counts and the check code, never a
 * name or phone, and approves the digest they matched against the report. An approved batch stays on screen, without
 * the button, until the operator applies it, or until the approval is older than the apply step accepts (7 days). The
 * list is read again after an approve and when the window regains focus, so an applied batch leaves it. Renders
 * nothing while no batch is validated and the last read worked.
 */
export function ImportApproval({ branchId, role }: { branchId: string; role: StaffRole | null }) {
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [failed, setFailed] = useState(false);
  const { t } = useLocale();
  // Re-rendered when the earliest approval on screen reaches its 7 days, so an open window stops showing "approved".
  const [now, setNow] = useState(() => Date.now());
  // Only the newest read may land, so a slow older answer cannot put an applied batch back.
  const readId = useRef(0);

  const load = useCallback(async () => {
    if (!role) return;
    const id = ++readId.current;
    const r = await importBatches(branchId, role, { state: 'validated' });
    if (id !== readId.current) return;
    if (r.ok) {
      setBatches(r.data);
      setNow(Date.now());
      setFailed(false);
    } else {
      setFailed(true);
    }
  }, [branchId, role]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      readId.current++;
    };
  }, [load]);

  const replace = useCallback((next: ImportBatch) => {
    // A batch that is no longer validated has nothing left to approve; drop it instead of keeping a dead button.
    setBatches((all) =>
      next.state === 'validated' ? all.map((b) => (b.id === next.id ? next : b)) : all.filter((b) => b.id !== next.id),
    );
  }, []);

  useEffect(() => {
    let next = Infinity;
    for (const b of batches) {
      if (b.approved_digest === undefined || b.approved_at === undefined) continue;
      const at = Date.parse(b.approved_at) + APPROVAL_VALID_MS;
      if (at > now) next = Math.min(next, at);
    }
    if (next === Infinity) return;
    // A timeout longer than 2^31-1 ms would fire at once: wait in steps; this effect runs again after each one.
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - now + 1, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [batches, now]);

  if (!role) return null;
  const failure = failed ? (
    <Banner tone="danger">
      {t('common.unexpectedError')}{' '}
      <Button variant="quiet" onClick={() => void load()}>
        {t('common.retry')}
      </Button>
    </Banner>
  ) : null;
  if (batches.length === 0) return failure;
  return (
    <div data-testid="import-approval" className="ia-list">
      {failure}
      {batches.map((b) => (
        <BatchPanel key={b.id} branchId={branchId} role={role} batch={b} now={now} onChange={replace} onApproved={() => void load()} />
      ))}
    </div>
  );
}

function BatchPanel({
  branchId,
  role,
  batch,
  now,
  onChange,
  onApproved,
}: {
  branchId: string;
  role: StaffRole;
  batch: ImportBatch;
  /** The current time, kept fresh by the list so an approval that expires while the window is open shows as expired. */
  now: number;
  onChange: (b: ImportBatch) => void;
  onApproved: () => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  // The digest the manager saw when the dialog opened. Only this one is ever sent.
  const [openedDigest, setOpenedDigest] = useState<string | null>(null);
  const [noticed, setNoticed] = useState(false);
  const { blocked, markConflict } = useConflictBlock(batch.version);
  const digest = batch.validated_digest;
  const code = digest ? importShortCode(digest) : '';
  // The apply step refuses an approval older than 7 days (IMPORT_STALE): show it as needing approval again.
  // The server refuses a second approval of an approved batch (IMPORT_APPROVAL_REQUIRED, the freeze guard), so an expired
  // approval offers no button: the operator validates the file again, which withdraws it.
  const hasApproval = batch.approved_digest !== undefined;
  const approved = hasApproval && (batch.approved_at === undefined || now - Date.parse(batch.approved_at) <= APPROVAL_VALID_MS);
  const expired = hasApproval && !approved;

  const reread = async () => {
    const r = await importBatch(branchId, batch.id, role);
    if (r.ok) onChange(r.data);
  };

  const { submit, pending, failure, reset } = useSubmit<ImportApprovalBody, ImportBatch>(async (body, m) => {
    const r = await approveImport(branchId, batch.id, body, role, m);
    if (!r.ok && 'problem' in r && (r.problem.code === 'VERSION_CONFLICT' || r.problem.code === 'IMPORT_NOT_VALIDATED')) {
      markConflict(body.expected_version);
      setNoticed(true);
      void reread();
      // The notice says what happened; the generic failure banner would repeat it.
      return { ok: true, data: batch };
    }
    return r;
  });

  const close = () => {
    reset();
    setOpen(false);
  };
  // A re-read that brought another digest (the operator re-validated): the code the manager matched no longer covers
  // the batch. Close the dialog; opening it again captures the new digest and shows the new count and code.
  useEffect(() => {
    if (open && openedDigest !== null && digest !== openedDigest) {
      reset();
      setOpen(false);
    }
  }, [open, openedDigest, digest, reset]);
  const confirm = async () => {
    // The re-read has not supplied a newer version yet: read again instead of sending the old one.
    if (blocked || !digest || openedDigest === null) {
      await reread();
      return;
    }
    const r = await submit({ approved_digest: openedDigest, expected_version: batch.version });
    if (r?.ok && r.data !== batch) {
      onChange(r.data);
      setNoticed(false);
      setOpen(false);
      onApproved();
    }
  };

  return (
    <section className="ia" aria-label={t('importApproval.title')}>
      <h2 className="ia-title">{t('importApproval.title')}</h2>
      <dl className="ia-counts">
        <dt>{t('importApproval.included')}</dt>
        <dd>{batch.row_counts.valid}</dd>
        <dt>{t('importApproval.excluded')}</dt>
        <dd>{batch.row_counts.error}</dd>
        <dt>{t('importApproval.code')}</dt>
        <dd>
          <bdi className="ia-code">{code}</bdi>
        </dd>
      </dl>
      <p className="appt-note">{t('importApproval.codeHint')}</p>
      {expired ? <Banner tone="danger">{t('importApproval.expired')}</Banner> : noticed ? <Banner tone="danger">{t('importApproval.changed')}</Banner> : null}
      {approved ? (
        <Banner tone="success">{t('importApproval.approved')}</Banner>
      ) : expired ? null : (
        <Button
          variant="primary"
          onClick={() => {
            setOpenedDigest(digest ?? null);
            setOpen(true);
          }}
        >
          {t('importApproval.approve')}
        </Button>
      )}
      <ConfirmDialog
        open={open && !hasApproval}
        title={t('importApproval.title')}
        body={blocked ? t('importApproval.changed') : t('importApproval.confirm', { count: batch.row_counts.valid, code })}
        confirmLabel={t('importApproval.approve')}
        pending={pending}
        failure={failure}
        onConfirm={() => void confirm()}
        onClose={close}
      />
    </section>
  );
}
