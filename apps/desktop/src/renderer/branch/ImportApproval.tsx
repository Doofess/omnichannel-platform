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
    setBatches((all) => all.map((b) => (b.id === next.id ? next : b)));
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
  const confirm = async () => {
    // The re-read has not supplied a newer version yet: read again instead of sending the old one.
    if (blocked || !digest) {
      await reread();
      return;
    }
    const r = await submit({ approved_digest: digest, expected_version: batch.version });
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
        <Button variant="primary" onClick={() => setOpen(true)}>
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
