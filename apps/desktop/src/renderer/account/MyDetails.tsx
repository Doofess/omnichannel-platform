import type { ActingRole } from '@omni/api-client';
import type { Me, MyContactBody, StaffCard } from '@omni/api-contract';
import { isEmail, isHomeAddress, type Gender } from '@omni/client-core/details';
import type { StringKey } from '@omni/strings';
import { useState } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { CardEditorDialog } from '../branch/CardEditorDialog';
import { useDateText } from '../calendar/dates';
import { parseDay } from '../members/standingText';
import { isFailure, problemCode, useFailureText, useIdempotentCall, useSingleFlight } from '../auth/support';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';

const GENDER_KEY: Record<Gender, StringKey> = {
  male: 'gender.male',
  female: 'gender.female',
  other: 'gender.other',
  prefer_not_to_say: 'gender.preferNotToSay',
};

type Errors = Partial<Record<'email' | 'home_address', StringKey>>;

/**
 * "My details" on the account page (D467): the names, gender and birth date are read-only here (only staff with
 * permission change them); the email and the home address are edited and sent with `PATCH /me/details`. The button
 * under them opens the person's own card in the card editor, where the photo and certificates are changed.
 */
export function MyDetails({
  me,
  branchId,
  role,
  onMeChanged,
}: {
  me: Me;
  branchId: string;
  role: ActingRole | null;
  onMeChanged: () => Promise<Me | null | void> | void;
}) {
  const { t } = useLocale();
  const dates = useDateText();
  const bridge = useBridge();
  const failureText = useFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const details = me.details;
  const [email, setEmail] = useState(details?.email ?? '');
  const [address, setAddress] = useState(details?.home_address ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [card, setCard] = useState<StaffCard | null>(null);
  const [opening, setOpening] = useState(false);

  if (!details) return null;
  const staff = details.kind === 'staff';
  const emailChanged = email.trim() !== (details.email ?? '');
  const addressChanged = staff && address.trim() !== (details.home_address ?? '');

  const save = () =>
    run(async () => {
      setFailure(null);
      setSaved(false);
      const found: Errors = {};
      if (emailChanged) {
        if (email.trim() === '') found.email = 'details.required';
        else if (!isEmail(email)) found.email = 'details.emailInvalid';
      }
      if (addressChanged && (address.trim() === '' || !isHomeAddress(address))) found.home_address = 'details.required';
      setErrors(found);
      if (Object.keys(found).length > 0) return;
      const change: Omit<MyContactBody, 'expected_version'> = {
        ...(emailChanged ? { email: email.trim() } : {}),
        ...(addressChanged ? { home_address: address.trim() } : {}),
      };
      let version = me.account_version;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const body: MyContactBody = { ...change, expected_version: version };
        const r = await call(`my-details:${JSON.stringify(body)}`, (key) => bridge.api.call('patchMyDetails', body, { idempotencyKey: key }));
        if (!isFailure(r)) {
          await onMeChanged();
          setSaved(true);
          return;
        }
        // Someone changed the account since it was read: read it again and retry once with the new version.
        if (attempt === 0 && problemCode(r) === 'VERSION_CONFLICT') {
          const fresh = await bridge.api.call('me');
          if (!isFailure(fresh) && fresh.data.account_version !== version) {
            version = fresh.data.account_version;
            continue;
          }
        }
        setFailure(failureText(r));
        return;
      }
    });

  const readCard = async () => {
    if (!role) return;
    const r = await bridge.api.call('myCard', branchId, role);
    if (isFailure(r)) setFailure(failureText(r));
    else setCard(r.data as StaffCard);
  };
  const openCard = async () => {
    setOpening(true);
    setFailure(null);
    try {
      await readCard();
    } finally {
      setOpening(false);
    }
  };

  const readOnly: [string, string | null][] = [
    [t('names.he'), details.name_he],
    [t('names.en'), details.name_en],
    [t('details.gender'), details.gender ? t(GENDER_KEY[details.gender]) : null],
    [t('details.birthDate'), details.birth_date ? dates.long(parseDay(details.birth_date)) : null],
  ];

  return (
    <section className="account-section" data-testid="account-details" aria-labelledby="account-details-title">
      <h2 id="account-details-title" className="account-heading">
        {t('account.details')}
      </h2>
      {failure ? <Banner tone="danger" onDismiss={() => setFailure(null)}>{failure}</Banner> : null}
      {/* Before the list, not in it: a value without a label would shift every row of the two-column list by one cell. */}
      {details.name_he == null && details.name_en == null ? (
        <span className="account-hint" data-testid="my-name-none">
          {t('person.noName')}
        </span>
      ) : null}
      <dl className="account-facts">
        {readOnly
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="account-fact">
              <dt className="account-label">{label}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
      </dl>
      <form
        className="account-group account-edit"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label={t('details.email')}
          data-testid="account-email"
          type="email"
          dir="ltr"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          {...(errors.email ? { error: t(errors.email) } : {})}
        />
        {staff ? (
          <TextField
            label={t('details.homeAddress')}
            data-testid="account-address"
            autoComplete="off"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            {...(errors.home_address ? { error: t(errors.home_address) } : {})}
          />
        ) : null}
        <div className="account-actions">
          <Button variant="primary" type="submit" busy={pending} disabled={!emailChanged && !addressChanged} data-testid="account-details-save">
            {t('cardEdit.save')}
          </Button>
          {saved ? (
            <span className="account-saved" role="status">
              {t('feedback.saved')}
            </span>
          ) : null}
        </div>
      </form>
      {staff && role ? (
        <div>
          <Button busy={opening} data-testid="account-card" onClick={() => void openCard()}>
            {t('account.photoAndCertificates')}
          </Button>
        </div>
      ) : null}
      {card && role ? (
        <CardEditorDialog
          card={card}
          mode="owner"
          branchId={branchId}
          role={role}
          reload={{ card: () => void readCard(), team: () => {} }}
          close={() => setCard(null)}
        />
      ) : null}
    </section>
  );
}
