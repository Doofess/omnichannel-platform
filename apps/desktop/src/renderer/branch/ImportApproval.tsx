import { useCallback, useEffect, useState } from 'react';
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

/**
 * The approve-only window for a validated member import (spec 3). A manager sees counts and the check code, never a
 * name or phone, and approves the digest they matched against the report. An approved batch stays on screen, without
 * the button, until the operator applies it. Renders nothing while no batch is validated.
 */
export function ImportApproval({ branchId, role }: { branchId: string; role: StaffRole | null }) {
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  useEffect(() => {
    if (!role) return;
    let live = true;
    void importBatches(branchId, role, { state: 'validated' }).then((r) => {
      if (live && r.ok) setBatches(r.data);
    });
    return () => {
      live = false;
    };
  }, [branchId, role]);

  const replace = useCallback((next: ImportBatch) => {
    // A batch that is no longer validated has nothing left to approve; drop it instead of keeping a dead button.
    setBatches((all) =>
      next.state === 'validated' ? all.map((b) => (b.id === next.id ? next : b)) : all.filter((b) => b.id !== next.id),
    );
  }, []);

  if (!role || batches.length === 0) return null;
  return (
    <div data-testid="import-approval" className="ia-list">
      {batches.map((b) => (
        <BatchPanel key={b.id} branchId={branchId} role={role} batch={b} onChange={replace} />
      ))}
    </div>
  );
}

function BatchPanel({
  branchId,
  role,
  batch,
  onChange,
}: {
  branchId: string;
  role: StaffRole;
  batch: ImportBatch;
  onChange: (b: ImportBatch) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  // The digest the manager saw when the dialog opened. Only this one is ever sent.
  const [openedDigest, setOpenedDigest] = useState<string | null>(null);
  const [noticed, setNoticed] = useState(false);
  const { blocked, markConflict } = useConflictBlock(batch.version);
  const digest = batch.validated_digest;
  const code = digest ? importShortCode(digest) : '';
  const approved = batch.approved_digest !== undefined;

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
      {noticed ? <Banner tone="danger">{t('importApproval.changed')}</Banner> : null}
      {approved ? (
        <Banner tone="success">{t('importApproval.approved')}</Banner>
      ) : (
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
        open={open && !approved}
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
