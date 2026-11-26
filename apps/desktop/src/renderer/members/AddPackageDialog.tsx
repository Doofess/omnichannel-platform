import { useEffect, useId, useRef, useState } from 'react';
import type { CreatePackageBody, CreatePackageResult, Member, PriceEntry, Provider } from '@omni/api-contract';
import { defaultPackageExpiry } from '@omni/booking-domain';
import { todayLocal } from '@omni/client-core';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { fetchMember } from '../appointments/api';
import { MemberSearch } from '../appointments/MemberSearch';
import { fetchProviders } from '../calendar/api';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/TextField';
import { ExpiryInput } from './ExpiryInput';
import { RequiredMark } from '../ui/RequiredMark';
import { partnerBlockReason } from './LinkPartnerDialog';
import { createPackage, priceList, type ActingRole } from './api';
import { useConflictBlock } from './useConflictBlock';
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
  /** The acting role has `members.couples`: a couples sale may name a partner to link (D316, D323). */
  mayCouples?: boolean | undefined;
  /** A VERSION_CONFLICT or MEMBER_ALREADY_LINKED: reload the member so the next press sends the new version; the input stays. */
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Sell personal/couples packages from the branch price list (plan 31); counselling keeps a count of 1 to 200
 * and an optional price per unit. Expiry defaults to one year (D161), or none. A member with a live partner can
 * get a couples package, which credits both partners. An unlinked member with a trainer can too, when the acting role
 * has `members.couples`: the sale names a partner of the same trainer, a centred window confirms the link (D278), and
 * the server links the pair and records the sale in one transaction (D316). A personal package for a member with no
 * trainer needs the first trainer. A press with something missing shows a line under the field and sends nothing
 * (D238). The expiry is a date in Asia/Jerusalem, never before today.
 */
export function AddPackageDialog({ open, ...rest }: AddPackageDialogProps) {
  return open ? <AddPackageForm {...rest} /> : null;
}

function AddPackageForm({ branchId, role, member, kind: initialKind, mayCouples = false, onConflict, onDone, onClose }: Omit<AddPackageDialogProps, 'open'>) {
  const locale = useLocale();
  const { t, tAbout, lang } = locale;
  const failureText = useFailureText();
  const today = todayLocal().toString();
  const [kind, setKind] = useState<AddKind>(initialKind);
  const [count, setCount] = useState('');
  const [price, setPrice] = useState('');
  const [prices, setPrices] = useState<PriceEntry[] | null>(null);
  const [priceFailure, setPriceFailure] = useState<Failure | null>(null);
  const [priceId, setPriceId] = useState('');
  const priceSelectId = useId();
  const [expiry, setExpiry] = useState(() => defaultPackageExpiry(todayLocal()).toString());
  const [noExpiry, setNoExpiry] = useState(false);
  const [trainer, setTrainer] = useState<string | null>(null);
  const [countError, setCountError] = useState(false);
  const [priceError, setPriceError] = useState(false);
  const [expiryError, setExpiryError] = useState(false);
  const [trainerError, setTrainerError] = useState(false);
  const [trainers, setTrainers] = useState<Provider[]>([]);
  const [partner, setPartner] = useState<Member | null>(null);
  const [partnerError, setPartnerError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const form = useRef<HTMLDivElement>(null);

  const trainerId = member.assigned_trainer?.staff_id ?? null;
  const canCouples = initialKind === 'personal' && mayCouples && (member.partner !== null || (trainerId !== null && member.bookable));
  // An unlinked member's couples sale names the partner to link.
  const needsPartner = kind === 'couples' && member.partner === null;
  const needsTrainer = kind === 'personal' && member.assigned_trainer === null;
  // How many partner reads have landed. After a conflict the press waits for the member read (a new `member` object) and,
  // for a sale that names a partner, a partner read; changing the kind or the partner does not lift the block.
  const [partnerReads, setPartnerReads] = useState(0);
  const [readFailure, setReadFailure] = useState<Failure | null>(null);
  const { blocked, markConflict } = useConflictBlock('sale', needsPartner ? [member, partnerReads] : [member]);
  const priced = kind !== 'counselling';
  const entries = prices?.filter((p) => p.kind === kind) ?? [];
  const selectedPrice = entries.find((p) => p.price_id === priceId);

  useEffect(() => {
    if (!priced) return;
    let live = true;
    setPrices(null);
    setPriceFailure(null);
    setPriceId('');
    void priceList(branchId, role).then((r) => {
      if (!live) return;
      if (r.ok) setPrices(r.data.prices);
      else setPriceFailure(failureOf(r));
    });
    return () => {
      live = false;
    };
  }, [priced, branchId, role]);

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

  // The partner picked in the dialog is not on the page, so the page's reload does not refresh it: read it here.
  const refreshPartner = async (id: string) => {
    const fresh = await fetchMember(branchId, id, role);
    setReadFailure(failureOf(fresh));
    if (!fresh.ok) return;
    setPartnerReads((n) => n + 1);
    // A late answer applies only while it is still the picked partner and not older than what is held (versions only go up).
    setPartner((cur) => (cur && cur.id === id && fresh.data.version >= cur.version ? fresh.data : cur));
  };

  const { submit, pending, failure, reset } = useSubmit<CreatePackageBody, CreatePackageResult>(async (body, m) => {
    const r = await createPackage(branchId, member.id, body, role, m);
    if (!r.ok && 'problem' in r && (r.problem.code === 'VERSION_CONFLICT' || r.problem.code === 'MEMBER_ALREADY_LINKED')) {
      if (r.problem.code === 'VERSION_CONFLICT') {
        markConflict('sale');
        // A sale that names a partner: read the partner again too, so the next press sends its current version.
        if (body.partner_member_id) void refreshPartner(body.partner_member_id);
      }
      onConflict();
    }
    return r;
  });

  // Reads the member (the page) and the named partner again, for a press while blocked and for Try again.
  const readAgain = () => {
    onConflict();
    if (needsPartner && partner) void refreshPartner(partner.id);
  };
  const readFailureBanner = readFailure ? (
    <Banner tone="danger">
      {failureText(readFailure)}{' '}
      <Button variant="quiet" onClick={readAgain}>
        {t('common.retry')}
      </Button>
    </Banner>
  ) : null;

  const confirm = async () => {
    // The reads the conflict asked for have not supplied a newer version: read again instead of sending the old ones.
    if (blocked) {
      readAgain();
      return;
    }
    const n = /^\d{1,4}$/.test(count.trim()) ? Number(count.trim()) : 0;
    const countBad = !priced && (n < 1 || n > MAX_COUNT);
    const minor = priced || price.trim() === '' ? undefined : (priceToMinor(price) ?? null);
    const priceBad = minor === null;
    const expiryBad = !noExpiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today);
    const trainerBad = needsTrainer && !trainer;
    setCountError(countBad);
    setPriceError(priceBad);
    setExpiryError(expiryBad);
    setTrainerError(trainerBad);
    const partnerBad = needsPartner && !partner;
    setPartnerError(partnerBad);
    if ((priced && !selectedPrice) || countBad || priceBad || expiryBad || trainerBad || partnerBad) {
      if (countBad) form.current?.querySelector<HTMLInputElement>('[data-field="count"]')?.focus();
      return;
    }
    const body: CreatePackageBody = {
      kind,
      ...(priced ? { price_id: selectedPrice!.price_id } : { count: n }),
      ...(noExpiry ? {} : { expires_on: expiry }),
      ...(minor !== undefined ? { price_per_workout_minor: minor } : {}),
      ...(needsTrainer && trainer ? { first_trainer_staff_id: trainer } : {}),
      expected_member_version: member.version,
      ...(needsPartner && partner ? { partner_member_id: partner.id, expected_partner_version: partner.version } : {}),
    };
    // A sale that links a pair asks first, in its own window (D278); only that confirmation sends it.
    if (needsPartner && !confirming) {
      setConfirming(true);
      return;
    }
    const r = await submit(body);
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  if (confirming && needsPartner && partner) {
    return (
      <ConfirmDialog
        open
        title={t('partner.linkTitle')}
        body={
          <>
            {t('partner.summary', { a: member.display_name, b: partner.display_name })}
            {readFailureBanner}
          </>
        }
        confirmLabel={t('partner.confirm')}
        onConfirm={() => void confirm()}
        pending={pending}
        failure={failure}
        onClose={() => {
          reset();
          setConfirming(false);
        }}
      />
    );
  }

  return (
    <Dialog
      open
      title={t('packages.addTitle')}
      onClose={close}
      closeDisabled={pending}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={pending} disabled={priced && !selectedPrice} onClick={() => void confirm()}>
            {t('packages.confirm')}
          </Button>
        </>
      }
    >
      <div className="book-form" ref={form}>
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {priceFailure ? <Banner tone="danger">{failureText(priceFailure)}</Banner> : null}
        {readFailureBanner}
        {canCouples ? (
          <div>
            <p className="appt-lead">{t('packages.kindLabel')}</p>
            <div className="chip-row">
              {(['personal', 'couples'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className="chip"
                  data-kind={k}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k);
                    setPriceId('');
                    setPartnerError(false);
                  }}
                >
                  {t(`package.kind.${k}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {kind === 'couples' && member.partner ? <p className="appt-note">{t('packages.couplesNote', { name: member.partner.display_name })}</p> : null}
        {needsPartner && trainerId ? (
          <div>
            <p className="appt-note">{t('partner.sameTrainer')}</p>
            <MemberSearch required branchId={branchId} role={role} value={partner} onChange={(m) => { setPartner(m); setPartnerError(false); }} trainerId={trainerId} disabledReason={(m) => partnerBlockReason(m, member, locale)} />
            {partnerError ? <p className="field-error">{t('partner.choose')}</p> : null}
          </div>
        ) : null}
        {needsTrainer ? (
          <div>
            <p className="appt-lead">
              {tAbout(member.form_of_address, 'packages.firstTrainer')}
              <RequiredMark />
            </p>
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
        {priced ? (
          <div className="field">
            <label className="field-label" htmlFor={priceSelectId}>{t('packages.priceListLabel')}<RequiredMark /></label>
            <select
              id={priceSelectId}
              className="field-input"
              value={selectedPrice?.price_id ?? ''}
              disabled={pending || prices === null || entries.length === 0}
              onChange={(e) => setPriceId(e.target.value)}
            >
              <option value="">{t(prices === null && !priceFailure ? 'common.loading' : 'packages.choosePrice')}</option>
              {entries.map((p) => (
                <option key={p.price_id} value={p.price_id}>
                  {t('packages.priceOption', {
                    size: p.size,
                    level: p.level,
                    price: new Intl.NumberFormat(lang === 'he' ? 'he-IL' : 'en-IL', { maximumFractionDigits: 2 }).format(p.price_minor / 100),
                  })}
                </option>
              ))}
            </select>
            {prices !== null && entries.length === 0 ? <p className="appt-note" role="status">{t('packages.noPrices')}</p> : null}
          </div>
        ) : (
          <TextField
            label={t('packages.countCounselling')}
            required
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
        )}
        <ExpiryInput
          value={expiry}
          noExpiry={noExpiry}
          min={today}
          {...(expiryError ? { error: t('packages.expiryPast') } : {})}
          onChange={(v) => {
            setExpiry(v.value);
            setNoExpiry(v.noExpiry);
            setExpiryError(false);
          }}
        />
        {!priced ? (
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
        ) : null}
      </div>
    </Dialog>
  );
}
