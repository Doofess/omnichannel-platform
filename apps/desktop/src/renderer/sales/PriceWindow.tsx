import { useRef, useState } from 'react';
import type { CreatePriceBody, PriceEntry, RetirePriceBody, UpdatePriceBody } from '@omni/api-contract';
import { formatNis, isLive, parseNis } from '@omni/client-core/sales';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextArea } from '../ui/TextArea';
import { TextField } from '../ui/TextField';
import { createPrice, retirePrice, updatePrice, type ActingRole } from './api';
import '../appointments/appointments.css';
import './sales.css';

export type PriceMode = 'add' | 'change' | 'retire';

export type PriceWindowProps = {
  branchId: string;
  role: ActingRole;
  mode: PriceMode;
  /** The row as last read; change and retire only. */
  entry?: PriceEntry;
  /** The live list as last read; add checks the chosen kind, size and level against it. */
  prices: PriceEntry[];
  /** Reads the list again and returns it, so the window can find its entry again (VERSION_CONFLICT, PRICE_RETIRED, PRICE_TAKEN). */
  onStale: () => Promise<PriceEntry[]>;
  /** The write went through: the text for the feedback window. The page closes this window and reloads the list. */
  onDone: (text: string) => void;
  onClose: () => void;
};

const SIZES = [1, 6, 12, 24, 48] as const;
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const KINDS = ['personal', 'couples'] as const;
type Kind = (typeof KINDS)[number];

type Body = CreatePriceBody | UpdatePriceBody | RetirePriceBody;

const RETIRED: Failure = { kind: 'problem', code: 'PRICE_RETIRED', problem: { status: 409, code: 'PRICE_RETIRED', fieldErrors: [] } };

/**
 * The centred window that adds, changes or removes a price list entry (D331, D278): a form, then a confirmation step that
 * shows what will change, then the send. The reason is required. Change and remove send the version as last read; after a
 * VERSION_CONFLICT the list is read again and the next Confirm sends the winner's version under a new key. If the entry is
 * gone, Confirm stays off.
 */
export function PriceWindow({ branchId, role, mode, entry, prices, onStale, onDone, onClose }: PriceWindowProps) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [kind, setKind] = useState<Kind>('personal');
  const [size, setSize] = useState<(typeof SIZES)[number]>(1);
  const [level, setLevel] = useState<number>(1);
  const [priceText, setPriceText] = useState('');
  const [reason, setReason] = useState('');
  const [priceError, setPriceError] = useState(false);
  const [reasonError, setReasonError] = useState(false);
  // The entry as last read. null: it is gone from the list, so Confirm stays off.
  const [cur, setCur] = useState<PriceEntry | null>(entry ?? null);
  // An answer the server did not give: a conflict that turned out to be a removal.
  const [forced, setForced] = useState<Failure | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  const { submit, pending, failure, reset } = useSubmit<Body, PriceEntry>(async (body, m) => {
    const r =
      mode === 'add'
        ? await createPrice(branchId, body as CreatePriceBody, role, m)
        : mode === 'change'
          ? await updatePrice(branchId, entry!.price_id, body as UpdatePriceBody, role, m)
          : await retirePrice(branchId, entry!.price_id, body as RetirePriceBody, role, m);
    const code = !r.ok && 'problem' in r ? r.problem.code : null;
    if (mode === 'add' && code === 'PRICE_TAKEN') {
      await stale.current();
      setStep('form');
    } else if (mode !== 'add' && (code === 'PRICE_RETIRED' || code === 'NOT_FOUND')) {
      await stale.current();
      setCur(null);
    } else if (mode !== 'add' && code === 'VERSION_CONFLICT') {
      const found = (await stale.current()).find((p) => p.price_id === entry!.price_id) ?? null;
      setCur(found);
      if (!found) setForced(RETIRED);
    }
    return r;
  });

  const kindLabel = (k: string) => (k === 'couples' ? t('sales.kindCouples') : t('sales.kindPersonal'));
  const itemOf = (k: string, s: number, l: number) => t('prices.item', { kind: kindLabel(k), size: s, level: l });
  const shown = cur ?? entry ?? null;
  const item = mode === 'add' ? itemOf(kind, size, level) : shown ? itemOf(shown.kind, shown.size, shown.level) : '';
  const taken = mode === 'add' && isLive(prices, kind, size, level);
  const needsPrice = mode !== 'retire';
  const minor = parseNis(priceText);
  const trimmed = reason.trim();
  const shownFailure = forced ?? failure;

  const next = () => {
    const bad = needsPrice && minor === null;
    setPriceError(bad);
    setReasonError(!trimmed);
    if (!trimmed) reasonRef.current?.focus();
    if (bad || !trimmed || taken) return;
    reset();
    setForced(null);
    setStep('confirm');
  };
  const back = () => {
    reset();
    setForced(null);
    setStep('form');
  };
  const confirm = async () => {
    if (mode !== 'add' && cur === null) return;
    const body: Body =
      mode === 'add'
        ? { kind, size, level, price_minor: minor!, reason: trimmed }
        : mode === 'change'
          ? { price_minor: minor!, reason: trimmed, expected_version: cur!.version }
          : { reason: trimmed, expected_version: cur!.version };
    const r = await submit(body);
    if (r?.ok) onDone(t(mode === 'add' ? 'feedback.priceAdded' : mode === 'change' ? 'feedback.priceChanged' : 'feedback.priceRetired'));
  };
  const close = () => {
    reset();
    onClose();
  };

  const title = t(mode === 'add' ? 'prices.addTitle' : mode === 'change' ? 'prices.changeTitle' : 'prices.retireTitle');
  const summary =
    mode === 'add'
      ? t('prices.confirmAdd', { item, price: formatNis(minor ?? 0, lang) })
      : mode === 'change'
        ? t('prices.confirmChange', { item, old: formatNis(shown?.price_minor ?? 0, lang), new: formatNis(minor ?? 0, lang) })
        : t('prices.confirmRetire', { item });

  return (
    <Dialog
      open
      title={title}
      onClose={close}
      closeDisabled={pending}
      actions={
        step === 'form' ? (
          <>
            <Button variant="quiet" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" disabled={taken} onClick={next}>
              {t('prices.next')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={back} disabled={pending}>
              {t('prices.back')}
            </Button>
            <Button variant="primary" busy={pending} disabled={mode !== 'add' && cur === null} onClick={() => void confirm()}>
              {t('prices.confirm')}
            </Button>
          </>
        )
      }
    >
      <div className="book-form">
        {shownFailure ? <Banner tone="danger">{failureText(shownFailure)}</Banner> : null}
        {step === 'confirm' ? (
          <p className="sl-summary" data-step="confirm">
            {summary}
          </p>
        ) : (
          <>
            {mode === 'add' ? (
              <>
                <div className="sl-choice" role="group" aria-label={t('prices.kind')}>
                  <p className="appt-lead">{t('prices.kind')}</p>
                  <div className="chip-row">
                    {KINDS.map((k) => (
                      <button key={k} type="button" className="chip" data-kind={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
                        {kindLabel(k)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sl-choice" role="group" aria-label={t('prices.size')}>
                  <p className="appt-lead">{t('prices.size')}</p>
                  <div className="chip-row">
                    {SIZES.map((s) => (
                      <button key={s} type="button" className="chip" data-size={s} aria-pressed={size === s} onClick={() => setSize(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sl-choice" role="group" aria-label={t('prices.level')}>
                  <p className="appt-lead">{t('prices.level')}</p>
                  <div className="chip-row">
                    {LEVELS.map((l) => (
                      <button key={l} type="button" className="chip" data-level={l} aria-pressed={level === l} onClick={() => setLevel(l)}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {taken ? <p className="field-error">{t('prices.takenHint')}</p> : null}
              </>
            ) : (
              <p className="sl-item">{item}</p>
            )}
            {needsPrice ? (
              <TextField
                label={t('prices.price')}
                required
                inputMode="decimal"
                autoComplete="off"
                value={priceText}
                onChange={(e) => {
                  setPriceText(e.target.value);
                  setPriceError(false);
                }}
                {...(priceError ? { error: t('prices.priceInvalid') } : {})}
              />
            ) : null}
            <TextArea
              ref={reasonRef}
              label={t('prices.reason')}
              value={reason}
              required
              onChange={(v) => {
                setReason(v);
                if (v.trim()) setReasonError(false);
              }}
              {...(reasonError ? { error: t('prices.reasonRequired') } : {})}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
