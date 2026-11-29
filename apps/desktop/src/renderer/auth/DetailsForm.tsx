import type { ActingRole } from '@omni/api-client';
import type { Me, MyDetailsBody, StaffCard } from '@omni/api-contract';
import { checkNameParts, inputOf, storedPartsOf, todayLocal, type NamePartsCheck, type NamePartsInput, type PartKey } from '@omni/client-core';
import {
  GENDERS,
  formForGender,
  isBirthDate,
  isEmail,
  type Gender,
  type LockedField,
} from '@omni/client-core/details';
import { defaultRole, rolesAt } from '@omni/client-core/roles';
import { PROFILE_LIMITS } from '@omni/booking-domain/profile';
import { formFor, t as translate, type StringKey } from '@omni/strings';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreparedRef } from '../../shared/bridge';
import { addressErrors, bodyOf, draftOf, withExactCity, type AddressDraft, type AddressErrors } from '../account/address';
import { useLocalities } from '../account/useLocalities';
import type { Failure } from '../app/failure';
import { useBridge, useLocale } from '../app/Providers';
import { CertificateEditor } from '../branch/CertificateEditor';
import { useCardSave } from '../branch/useCardSave';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { FileDrop } from '../ui/FileDrop';
import { HomeAddressFields } from '../ui/HomeAddressFields';
import { NameFields } from '../ui/NameFields';
import { RequiredMark } from '../ui/RequiredMark';
import { TextField } from '../ui/TextField';
import { useMediaFailureText, useUpload } from '../ui/useUpload';
import { AuthCard } from './AuthCard';
import { isFailure, problemCode, useFailureText, useIdempotentCall, useSingleFlight } from './support';
import './details.css';

const GENDER_KEY: Record<Gender, StringKey> = {
  male: 'gender.male',
  female: 'gender.female',
  other: 'gender.other',
  prefer_not_to_say: 'gender.preferNotToSay',
};

type Errors = Partial<Record<'gender' | 'birth_date' | 'email' | 'photo', StringKey>>;
type Phase = 'form' | 'photo-failed';

/**
 * The first-sign-in details form for staff (D464, D465; Windows is staff-only, D145): a round photo, the names, gender,
 * birth date, email, home address and certificates. A form that opens again after the account confirmed it once
 * shows the fields the server lists in `me.details.locked` read-only and sends them back as received (D467). The copy
 * follows the chosen gender, the slash form until one is picked.
 */
export function DetailsForm({ me, branchId }: { me: Me; branchId: string }) {
  const { lang } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const mediaFailureText = useMediaFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();

  // The details the form works from: `me.details` at first, then what a reread of `me` answered (another device may have
  // confirmed the form meanwhile, which locks fields).
  const [details, setDetails] = useState<Me['details']>(me.details);
  const lockedIn = (d: Me['details']) => (d?.locked ?? []) as readonly string[];
  const isLocked = (f: LockedField) => lockedIn(details).includes(f);

  const [names, setNames] = useState<NamePartsInput>(() => inputOf(details));
  const [namesShown, setNamesShown] = useState<NamePartsCheck | null>(null);
  const [gender, setGender] = useState<Gender | null>(details?.gender ?? null);
  const [birth, setBirth] = useState(details?.birth_date ?? '');
  // A half-typed date reads '' but is not an empty field: it says the date is not valid, not that it is required.
  const [birthPartial, setBirthPartial] = useState(false);
  const [email, setEmail] = useState(details?.email ?? '');
  const [address, setAddress] = useState<AddressDraft>(() => draftOf(details?.home_address, lang));
  const [addressErrs, setAddressErrs] = useState<AddressErrors>({});
  const list = useLocalities();
  const [photo, setPhoto] = useState<PreparedRef | null>(null);
  // The server lists `photo` in `missing` exactly while it would refuse the form for it (D505): the photo is then required
  // and goes onto the card before the details.
  const [photoRequired, setPhotoRequired] = useState(details?.missing.includes('photo') === true);
  // What the current pick uploaded and whether the card holds it, so a retry neither uploads nor saves it again.
  const sentPhoto = useRef<{ token: string; mediaId?: string; saved: boolean } | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('form');

  const role: ActingRole | null = defaultRole(rolesAt(me, branchId));
  const { upload } = useUpload(role ?? 'trainer');

  // Copy follows the chosen gender: the slash form until one is picked (the person's saved form is not used here).
  const form = formFor(formForGender(gender));
  const tf = (key: StringKey, args?: Record<string, string | number>) => translate(key, { lang, form }, args);

  const [card, setCard] = useState<StaffCard | null>(null);
  const loadCard = useCallback(async () => {
    if (!role) return;
    const r = await bridge.api.call('myCard', branchId, role);
    if (!isFailure(r)) setCard(r.data as StaffCard);
  }, [bridge, branchId, role]);
  useEffect(() => {
    void loadCard();
  }, [loadCard]);

  const choosePhoto = (ref: PreparedRef) => {
    if (photo) void bridge.media.discard(photo.token);
    sentPhoto.current = null;
    setPhoto(ref);
  };
  const dropPhoto = () => {
    if (photo) void bridge.media.discard(photo.token);
    sentPhoto.current = null;
    setPhoto(null);
  };

  /** The fields' errors; a locked field is never checked, the held value goes back as it came. */
  function validate(d: Me['details']): {
    errors: Errors;
    names: NamePartsCheck;
    address: AddressDraft;
    addressErrors: AddressErrors;
    body: Omit<MyDetailsBody, 'expected_version'> | null;
  } {
    const isLocked = (f: LockedField) => lockedIn(d).includes(f);
    const found: Errors = {};
    const today = todayLocal().toString();
    // Staff need both languages, each a first and a last name (D464, D542). A language the form holds (D467) is held as a whole: its
    // stored parts stand in for the typed ones, so it is never checked and goes back as received. A language that is not held is
    // compared with nothing: the server checks every name of a form that is not locked, the prefilled one too.
    const held = inputOf(d);
    const heHeld = isLocked('name_he');
    const enHeld = isLocked('name_en');
    const typed: NamePartsInput = {
      firstHe: heHeld ? held.firstHe : names.firstHe,
      lastHe: heHeld ? held.lastHe : names.lastHe,
      firstEn: enHeld ? held.firstEn : names.firstEn,
      lastEn: enHeld ? held.lastEn : names.lastEn,
    };
    const stored = storedPartsOf(d);
    const storedHeld = {
      first_name_he: heHeld ? stored.first_name_he : null,
      last_name_he: heHeld ? stored.last_name_he : null,
      first_name_en: enHeld ? stored.first_name_en : null,
      last_name_en: enHeld ? stored.last_name_en : null,
    };
    const checkedNames = checkNameParts(typed, storedHeld, 'both');
    if (!isLocked('gender') && gender === null) found.gender = 'details.required';
    if (!isLocked('birth_date')) {
      if (birthPartial) found.birth_date = 'details.birthDateInvalid';
      else if (birth.trim() === '') found.birth_date = 'details.required';
      else if (!isBirthDate(birth, today)) found.birth_date = 'details.birthDateInvalid';
    }
    if (photoRequired && !photo) found.photo = 'details.required';
    if (email.trim() === '') found.email = 'details.required';
    else if (!isEmail(email)) found.email = 'details.emailInvalid';
    // Text typed in the city field and not picked is resolved when it names one city exactly; the address is optional (D507).
    const resolved = withExactCity(address, list.localities);
    const addressFound = addressErrors(resolved, d?.home_address);
    const none = { errors: found, names: checkedNames, address: resolved, addressErrors: addressFound };
    if (!checkedNames.ok || Object.keys(found).length > 0 || Object.keys(addressFound).length > 0 || gender === null) return { ...none, body: null };
    return {
      ...none,
      body: {
        first_name_he: checkedNames.first_name_he,
        last_name_he: checkedNames.last_name_he,
        first_name_en: checkedNames.first_name_en,
        last_name_en: checkedNames.last_name_en,
        gender: isLocked('gender') ? (d?.gender ?? gender) : gender,
        birth_date: isLocked('birth_date') ? (d?.birth_date ?? birth) : birth,
        email: email.trim(),
        home_address: bodyOf(resolved),
      },
    };
  }

  const finish = () => void queryClient.invalidateQueries({ queryKey: ['me'] });

  /**
   * The photo goes to the person's own card. Null when it is saved or there is nothing to save, otherwise the failure
   * text. A pick that was uploaded or saved is not sent again.
   */
  async function savePhoto(): Promise<string | null> {
    if (!photo || !role) return null;
    if (sentPhoto.current?.saved) return null;
    const sent = (sentPhoto.current ??= { token: photo.token, saved: false });
    try {
      const cardRead = await bridge.api.call('myCard', branchId, role);
      if (isFailure(cardRead)) return failureText(cardRead);
      const own = cardRead.data as StaffCard;
      sent.mediaId ??= await upload(photo, 'staff_photo');
      const r = await bridge.api.call(
        'saveCard',
        branchId,
        own.staff_id,
        { photo_media_id: sent.mediaId, expected_version: own.version },
        role,
        { idempotencyKey: crypto.randomUUID() },
      );
      if (isFailure(r)) return failureText(r);
      sent.saved = true;
      return null;
    } catch (e) {
      return mediaFailureText(e as Failure);
    }
  }

  /** Takes a fresh `me.details` into the form: the fields it now locks show the held values; what else was typed stays. */
  function adopt(fresh: Me['details']) {
    setDetails(fresh);
    const held = lockedIn(fresh);
    setPhotoRequired((was) => was && fresh?.missing.includes('photo') === true);
    if (!fresh) return;
    // A language that is now held shows its stored parts, both of them; what else was typed stays.
    const stored = inputOf(fresh);
    if (held.includes('name_he')) setNames((cur) => ({ ...cur, firstHe: stored.firstHe, lastHe: stored.lastHe }));
    if (held.includes('name_en')) setNames((cur) => ({ ...cur, firstEn: stored.firstEn, lastEn: stored.lastEn }));
    if (held.includes('gender')) setGender(fresh.gender ?? null);
    if (held.includes('birth_date')) {
      setBirth(fresh.birth_date ?? '');
      setBirthPartial(false);
    }
  }

  const save = () =>
    run(async () => {
      setFailure(null);
      let current = details;
      let checked = validate(current);
      setErrors(checked.errors);
      setNamesShown(checked.names);
      setAddressErrs(checked.addressErrors);
      setAddress(checked.address);
      if (!checked.body) return;
      if (photoRequired) {
        // The gate shows this form only to staff of this PC's branch. Without a role here there is no card to save the
        // photo to, so nothing is sent and the photo stays required.
        if (!role) return setFailure(tf('common.unexpectedError'));
        const text = await savePhoto();
        if (text !== null) return setFailure(text);
        setPhotoRequired(false);
      }
      let version = me.account_version;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const expected = version;
        const body: MyDetailsBody = { ...checked.body, expected_version: expected };
        const r = await call(`details:${JSON.stringify(body)}`, (key) => bridge.api.call('putMyDetails', body, { idempotencyKey: key }));
        if (!isFailure(r)) {
          if ((await savePhoto()) === null) return finish();
          return setPhase('photo-failed');
        }
        const code = problemCode(r);
        // Someone changed the account since it was read (or confirmed this form on another device): read it again.
        if ((attempt === 0 && code === 'VERSION_CONFLICT') || code === 'FORBIDDEN') {
          const fresh = await bridge.api.call('me');
          if (!isFailure(fresh)) {
            adopt(fresh.data.details);
            // The form was completed elsewhere: the app leaves it, with no error.
            if (fresh.data.profile_completion_required === false) return finish();
            if (code === 'VERSION_CONFLICT') {
              version = fresh.data.account_version;
              current = fresh.data.details;
              checked = validate(current);
              setErrors(checked.errors);
              setNamesShown(checked.names);
              setAddressErrs(checked.addressErrors);
              setAddress(checked.address);
              if (!checked.body) return;
              continue;
            }
          }
        }
        setFailure(failureText(r));
        return;
      }
    });

  if (phase === 'photo-failed') {
    return (
      <AuthCard title={tf('details.title')}>
        <div className="auth-form">
          <Banner tone="danger">{tf('details.photoFailed')}</Banner>
          <div className="auth-actions">
            <Button variant="primary" onClick={finish}>
              {tf('common.continue')}
            </Button>
          </div>
        </div>
      </AuthCard>
    );
  }

  const genderLocked = isLocked('gender');
  return (
    <AuthCard title={tf('details.title')} lead={tf('details.subtitle')} wide>
      <form
        className="auth-form dt-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {failure ?? list.failure ? <Banner tone="danger">{failure ?? list.failure}</Banner> : null}

        <div className="dt-photo-row" data-testid="details-photo">
          <FileDrop
            kind="photo"
            label={tf('cardEdit.photo')}
            disabled={pending}
            required={photoRequired}
            current={
              photo?.thumbDataUrl ? <img className="dt-photo" data-testid="details-photo-preview" src={photo.thumbDataUrl} alt={tf('cardEdit.photo')} /> : null
            }
            onChosen={(c) => choosePhoto(c.file)}
          />
          {errors.photo ? (
            <p className="field-error" data-testid="details-photo-error">
              {tf(errors.photo)}
            </p>
          ) : null}
          {photoRequired ? null : <p className="dt-help">{tf('details.optional')}</p>}
          {photo ? (
            <Button variant="quiet" disabled={pending} onClick={dropPhoto}>
              {tf('media.remove')}
            </Button>
          ) : null}
        </div>

        <NameFields
          testIdPrefix="details-name"
          value={names}
          onChange={(k: PartKey, v: string) => (setNames((cur) => ({ ...cur, [k]: v })), setNamesShown(null))}
          shown={namesShown}
          hint={false}
          rule="both"
          locked={{ he: isLocked('name_he'), en: isLocked('name_en') }}
        />

        <div className="dt-field" role="group" aria-labelledby="dt-gender-label">
          <span id="dt-gender-label" className="field-label">
            {tf('details.gender')}
            {genderLocked ? null : <RequiredMark />}
          </span>
          <div className="chip-row dt-chips">
            {GENDERS.map((g) => (
              <button
                key={g}
                type="button"
                className="chip"
                data-testid={`details-gender-${g}`}
                aria-pressed={gender === g}
                disabled={genderLocked || pending}
                onClick={() => setGender(g)}
              >
                {tf(GENDER_KEY[g])}
              </button>
            ))}
          </div>
          {errors.gender ? <p className="field-error">{tf(errors.gender)}</p> : null}
        </div>

        <div className="dt-grid">
          <TextField
            label={tf('details.birthDate')}
            required
            data-testid="details-birth-date"
            type="date"
            max={todayLocal().toString()}
            value={birth}
            disabled={isLocked('birth_date')}
            onChange={(e) => (setBirth(e.target.value), setBirthPartial(e.target.validity.badInput))}
            onBlur={(e) => setBirthPartial(e.target.validity.badInput)}
            {...(errors.birth_date ? { error: tf(errors.birth_date) } : {})}
          />
          <div className="dt-field">
            <TextField
              label={tf('details.email')}
              required
              data-testid="details-email"
              type="email"
              dir="ltr"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              {...(errors.email ? { error: tf(errors.email) } : {})}
            />
            <p className="dt-help">{tf('details.emailHelp')}</p>
          </div>
        </div>

        <HomeAddressFields value={address} onChange={setAddress} localities={list.localities} errors={addressErrs} testIdPrefix="details" />

        {card && role ? (
          <Certificates card={card} role={role} branchId={branchId} reload={() => void loadCard()} title={tf('details.certificates')} />
        ) : null}

        <div className="auth-actions">
          <Button variant="primary" type="submit" busy={pending} data-testid="details-save">
            {tf('details.save')}
          </Button>
          <Button variant="quiet" disabled={pending} onClick={() => void bridge.auth.signOut()}>
            {tf('account.signOut')}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}

/** The person's own certificates: the card's list and the card editor's certificate editor, which writes on its own Save. */
function Certificates({
  card,
  role,
  branchId,
  reload,
  title,
}: {
  card: StaffCard;
  role: ActingRole;
  branchId: string;
  reload: () => void;
  title: string;
}) {
  const save = useCardSave(branchId, card.staff_id, role, reload);
  const t = useLocale().t;
  const [adding, setAdding] = useState(false);
  const sorted = [...card.certificates].sort((a, b) => a.position - b.position);
  const room = sorted.length < PROFILE_LIMITS.certificatesMax;
  return (
    <div className="dt-field" data-testid="details-certificates">
      <span className="field-label">{title}</span>
      {sorted.length > 0 ? (
        <ul className="dt-certs">
          {sorted.map((c) => (
            <li key={c.id}>{c.title}</li>
          ))}
        </ul>
      ) : null}
      {adding ? (
        <CertificateEditor
          role={role}
          save={save}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : room && card.media_complete ? (
        <div>
          <Button variant="secondary" icon="add" data-testid="cert-add" onClick={() => setAdding(true)}>
            {t('certificate.add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
