import type { ActingRole } from '@omni/api-client';
import type { StaffCard, VisibilityBody } from '@omni/api-contract';
import { useRef, useState } from 'react';
import { useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/TextField';
import { useMediaFailureText } from '../ui/useUpload';
import { useCardSave } from './useCardSave';

type Row = { key: string; label: string; target: VisibilityBody['target']; certificateId?: string; hidden: boolean };
type Label = 'card' | 'photo' | 'background' | 'certificate';

/** One row per thing a manager can hide, read from a card. Photo and background appear only when present. */
function rowsOf(card: StaffCard, label: (k: Label) => string): Row[] {
  const rows: Row[] = [{ key: 'card', label: label('card'), target: 'card', hidden: card.hidden === true }];
  if (card.photo) rows.push({ key: 'photo', label: label('photo'), target: 'photo', hidden: card.photo_hidden === true });
  if (card.background)
    rows.push({ key: 'background', label: label('background'), target: 'background', hidden: card.background_hidden === true });
  for (const c of [...card.certificates].sort((a, b) => a.position - b.position))
    rows.push({ key: `cert-${c.id}`, label: c.title, target: 'certificate', certificateId: c.id, hidden: c.hidden === true });
  return rows;
}

/** The version the server checks for a row: a certificate has its own; the card, photo and background share the card's. */
function versionOf(card: StaffCard, r: Row): number {
  if (r.certificateId === undefined) return card.version;
  return card.certificates.find((c) => c.id === r.certificateId)?.version ?? card.version;
}

/**
 * The manager's hide/unhide dialog (the phone's `VisibilitySheet`). Apply sends one call per changed row (card, photo,
 * background, then certificates), each with the version the previous call returned. A failure stops the sequence; rows
 * already applied stay applied, the card is re-read, and the next Apply sends only the rows that still differ.
 */
export function VisibilityDialog({
  card,
  branchId,
  role,
  reload,
  close,
}: {
  card: StaffCard;
  branchId: string;
  role: ActingRole;
  reload: { card: () => void; team: () => void };
  close: () => void;
}) {
  const t = useT();
  const failureText = useMediaFailureText();
  const save = useCardSave(branchId, card.staff_id, role, reload.card);
  const [desired, setDesired] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonBox = useRef<HTMLDivElement>(null);
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  // A press with nothing changed explains it; the line clears as a switch is flipped.
  const [unchanged, setUnchanged] = useState(false);

  const label = (k: Label) => t(`visibility.${k}`);
  const rows = rowsOf(card, label);
  const want = (r: Row) => desired[r.key] ?? r.hidden;
  const pending = rows.filter((r) => want(r) !== r.hidden);
  const reasonText = reason.trim();

  async function apply() {
    if (busy.current) return;
    if (pending.length === 0) return setUnchanged(true);
    if (!reasonText) {
      setReasonError(true);
      reasonBox.current?.querySelector('input')?.focus();
      return;
    }
    busy.current = true;
    setWorking(true);
    try {
      let current = card;
      for (const r of rowsOf(card, label)) {
        if (want(r) === r.hidden) continue;
        const result = await save.visibility.submit({
          target: r.target,
          ...(r.certificateId ? { certificate_id: r.certificateId } : {}),
          hidden: want(r),
          reason: reasonText,
          expected_version: versionOf(current, r),
        });
        if (!result?.ok) {
          // What was applied before the failure stays; show the card as it is now.
          reload.card();
          return;
        }
        current = result.data;
      }
      reload.card();
      reload.team();
      close();
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  return (
    <Dialog
      open
      title={`${t('visibility.title')} · ${card.display_name}`}
      onClose={close}
      closeDisabled={working}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={working}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={working} onClick={() => void apply()} data-testid="visibility-apply">
            {t('visibility.apply')}
          </Button>
        </>
      }
    >
      <div className="ce">
        <p className="ce-help">{t('visibility.hiddenNote')}</p>
        {save.visibility.failure ? <Banner tone="danger">{failureText(save.visibility.failure)}</Banner> : null}
        <ul className="ce-vis">
          {rows.map((r) => (
            <li key={r.key}>
              <label className="ce-check">
                <input
                  type="checkbox"
                  data-testid={`vis-${r.key}`}
                  checked={want(r)}
                  disabled={working}
                  onChange={(e) => {
                    setUnchanged(false);
                    setDesired((d) => ({ ...d, [r.key]: e.target.checked }));
                  }}
                />
                <span className="ce-vis-label">{r.label}</span>
                <span className="ce-vis-state" data-testid={`vis-${r.key}-word`}>
                  {want(r) ? t('visibility.hidden') : t('visibility.shown')}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div ref={reasonBox}>
          <TextField
            label={t('visibility.reason')}
            required
            value={reason}
            maxLength={500}
            data-testid="reason-input"
            error={reasonError && !reasonText ? t('common.reasonRequired') : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value.trim()) setReasonError(false);
            }}
          />
        </div>
        {unchanged ? (
          <p className="field-error" data-testid="visibility-unchanged">
            {t('visibility.unchanged')}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
