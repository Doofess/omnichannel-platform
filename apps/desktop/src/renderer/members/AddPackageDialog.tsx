import { useEffect, useRef, useState } from 'react';
import type { CreatePackageBody, CreatePackageResult, Member, Provider } from '@omni/api-contract';
import { defaultPackageExpiry } from '@omni/booking-domain';
import { todayLocal } from '@omni/client-core';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchProviders } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/TextField';
import { createPackage, type ActingRole } from './api';
import '../appointments/appointments.css';

export type AddKind = 'personal' | 'couples' | 'counselling';

const MAX_COUNT = 200;
const MAX_PRICE_MINOR = 10_000_000; // 100,000 ₪

/** The price typed in ₪ (comma or dot) as integer agorot; null when it is not a price from 0 to 100,000 ₪. */
export function priceToMinor(text: string): number | null {
  const v = text.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  const minor = Math.round(Number(v) * 100);
  return minor <= MAX_PRICE_MINOR ? minor : null;
}

export type AddPackageDialogProps = {
  open: boolean;
  branchId: string;
  role: ActingRole;
  member: Member;
  kind: AddKind;
  /** A VERSION_CONFLICT: reload the member so the next press sends the new version; the input stays. */
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Enter a package (D101, plan 21 ruling 5; the phone's AddPackageSheet): a count of 1 to 200, an expiry (default one
 * year, D161, or none) and an optional price per unit typed in ₪ and sent as agorot. A member with a live partner can
 * get a couples package, which credits both partners (consultant or manager). A personal package for a member with no
 * trainer needs the first trainer. A press with something missing shows a line under the field and sends nothing
 * (D238). The expiry is a date in Asia/Jerusalem, never before today.
 */
export function AddPackageDialog({ open, ...rest }: AddPackageDialogProps) {
  return open ? <AddPackageForm {...rest} /> : null;
}

function AddPackageForm({ branchId, role, member, kind: initialKind, onConflict, onDone, onClose }: Omit<AddPackageDialogProps, 'open'>) {
  const { t, tAbout } = useLocale();
  const failureText = useFailureText();
  const today = todayLocal().toString();
  const [kind, setKind] = useState<AddKind>(initialKind);
  const [count, setCount] = useState('');
  const [price, setPrice] = useState('');
  const [expiry, setExpiry] = useState(() => defaultPackageExpiry(todayLocal()).toString());
  const [noExpiry, setNoExpiry] = useState(false);
  const [trainer, setTrainer] = useState<string | null>(null);
  const [countError, setCountError] = useState(false);
  const [priceError, setPriceError] = useState(false);
  const [expiryError, setExpiryError] = useState(false);
  const [trainerError, setTrainerError] = useState(false);
  const [trainers, setTrainers] = useState<Provider[]>([]);
  const form = useRef<HTMLDivElement>(null);

  const canCouples = initialKind === 'personal' && member.partner !== null && (role === 'consultant' || role === 'manager');
  const needsTrainer = kind === 'personal' && member.assigned_trainer === null;

  useEffect(() => {
    if (!needsTrainer) return;
    let live = true;
    void fetchProviders(branchId, role).then((r) => {
      if (live && r.ok) setTrainers(r.data.filter((p) => p.provider_profiles.some((x) => x.kind === 'trainer' && x.enabled)));
    });
    return () => {
      live = false;
    };
  }, [needsTrainer, branchId, role]);

  const { submit, pending, failure, reset } = useSubmit<CreatePackageBody, CreatePackageResult>(async (body, m) => {
    const r = await createPackage(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict();
    return r;
  });

  const confirm = async () => {
    const n = /^\d{1,4}$/.test(count.trim()) ? Number(count.trim()) : 0;
    const countBad = n < 1 || n > MAX_COUNT;
    const minor = price.trim() === '' ? undefined : (priceToMinor(price) ?? null);
    const priceBad = minor === null;
    const expiryBad = !noExpiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today);
    const trainerBad = needsTrainer && !trainer;
    setCountError(countBad);
    setPriceError(priceBad);
    setExpiryError(expiryBad);
    setTrainerError(trainerBad);
    if (countBad || priceBad || expiryBad || trainerBad) {
      if (countBad) form.current?.querySelector<HTMLInputElement>('[data-field="count"]')?.focus();
      return;
    }
    const body: CreatePackageBody = {
      kind,
      count: n,
      ...(noExpiry ? {} : { expires_on: expiry }),
      ...(minor !== undefined ? { price_per_workout_minor: minor } : {}),
      ...(needsTrainer && trainer ? { first_trainer_staff_id: trainer } : {}),
      expected_member_version: member.version,
    };
    const r = await submit(body);
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open
      title={t('packages.add')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => void confirm()}>
            {t('packages.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form" ref={form}>
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {canCouples ? (
          <div>
            <p className="appt-lead">{t('packages.kindLabel')}</p>
            <div className="chip-row">
              {(['personal', 'couples'] as const).map((k) => (
                <button key={k} type="button" className="chip" data-kind={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {t(`package.kind.${k}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {kind === 'couples' && member.partner ? <p className="appt-note">{t('packages.couplesNote', { name: member.partner.display_name })}</p> : null}
        {needsTrainer ? (
          <div>
            <p className="appt-lead">{tAbout(member.form_of_address, 'packages.firstTrainer')}</p>
            <div className="chip-row">
              {trainers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="chip"
                  aria-pressed={p.id === trainer}
                  onClick={() => {
                    setTrainer(p.id);
                    setTrainerError(false);
                  }}
                >
                  {p.display_name}
                </button>
              ))}
            </div>
            {trainerError ? <p className="field-error">{t('reassign.pickRequired')}</p> : null}
          </div>
        ) : null}
        <TextField
          label={t(kind === 'counselling' ? 'packages.countCounselling' : 'packages.countPersonal')}
          value={count}
          inputMode="numeric"
          maxLength={4}
          autoFocus
          data-field="count"
          onChange={(e) => {
            setCount(e.target.value);
            setCountError(false);
          }}
          {...(countError ? { error: t('packages.countInvalid') } : {})}
        />
        {noExpiry ? null : (
          <TextField
            label={t('packages.expiry')}
            type="date"
            value={expiry}
            min={today}
            onChange={(e) => {
              setExpiry(e.target.value);
              setExpiryError(false);
            }}
            {...(expiryError ? { error: t('packages.expiryPast') } : {})}
          />
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={noExpiry}
            onChange={(e) => {
              setNoExpiry(e.target.checked);
              setExpiryError(false);
            }}
          />
          <span>{t('packages.noExpiry')}</span>
        </label>
        <TextField
          label={t('packages.price')}
          value={price}
          inputMode="decimal"
          maxLength={9}
          onChange={(e) => {
            setPrice(e.target.value);
            setPriceError(false);
          }}
          {...(priceError ? { error: t('packages.priceInvalid') } : {})}
        />
      </div>
    </Dialog>
  );
}
