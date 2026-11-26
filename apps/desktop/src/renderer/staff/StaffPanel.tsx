import type { StringKey } from '@omni/strings';
import { formatPhone, todayLocal } from '@omni/client-core';
import { tenure } from '@omni/client-core/details';
import { sortRoles } from '@omni/client-core/staff';
import { NAME_MAX, START_DATE_MIN, latestStartDate, type StaffRow } from '@omni/api-contract';
import type { ReactNode } from 'react';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import type { usePersonForm } from '../members/usePersonForm';
import { parseDay } from '../members/standingText';
import { Avatar } from '../ui/Avatar';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import { DateField, GenderChips } from '../ui/GenderBirthFields';
import { HomeAddressFields } from '../ui/HomeAddressFields';
import { RemoteImage } from '../ui/RemoteImage';
import { RoleLine } from '../ui/RoleWord';
import { TextField } from '../ui/TextField';
import { addressLine } from './addressLine';
import { tenureText } from './tenure';

const GENDER_KEY: Record<string, StringKey> = {
  male: 'gender.male',
  female: 'gender.female',
  other: 'gender.other',
  prefer_not_to_say: 'gender.preferNotToSay',
};

/**
 * Edit mode of the open card (S06, D512). The page owns the form (`usePersonForm`), so a list read again does not drop the
 * draft. `contact` is false on the viewer's own row: email and address stay text there. The three controls are the ones that
 * take effect when confirmed in their own window (roles, access, sign-out); each is null where the viewer may not use it.
 */
export type PanelEdit = {
  form: ReturnType<typeof usePersonForm>;
  contact: boolean;
  /** The phone is an input (accounts.recover, not the viewer's own row). */
  canPhone: boolean;
  /** The phone's own error as text: a number that is not one, or the refusal of the number call. */
  phoneError: string | null;
  /** The failure of the last save, as text. */
  failure: string | null;
  rolesControl: ReactNode;
  accessControl: ReactNode;
  signOutControl: ReactNode;
  onSave: () => void;
  onCancel: () => void;
};

/**
 * The open staff card (S06, D512): the heading (the round photo at the top middle, then name, roles and tenure; pressing it
 * collapses the card), the pencil at the end of the heading row (only when the viewer may edit the person), and the person's
 * details as plain selectable text under their labels. In edit mode (`edit`) the typed fields become inputs where the text
 * was, with Save and Cancel at the bottom.
 */
export function StaffPanel({
  row,
  own,
  canEdit,
  today,
  id,
  onCollapse,
  onEdit,
  onPhotoExpired,
  edit = null,
}: {
  row: StaffRow;
  own: boolean;
  canEdit: boolean;
  today: string;
  id: string;
  onCollapse: () => void;
  onEdit: () => void;
  onPhotoExpired: () => void;
  edit?: PanelEdit | null;
}) {
  const { t, tAbout, lang } = useLocale();
  const dates = useDateText();
  const bodyId = `${id}-body`;
  const word = (r: string) => tAbout(null, `account.role.${r}` as StringKey);
  const tenureLine = tenureText(tenure(row.started_on, today), t) ?? undefined;
  const empty = t('staff.emptyValue');
  const text = (v: string | null | undefined): ReactNode => (v ? <bdi>{v}</bdi> : empty);
  const ltr = (v: string | null | undefined): ReactNode =>
    v ? (
      <bdi dir="ltr" className="st-ltr">
        {v}
      </bdi>
    ) : (
      empty
    );
  // D513c: one marker for a person who never signed in and for a changed number not verified yet.
  const unverified = row.phone_verified === false ? (
    <span className="st-unverified" data-testid="staff-unverified">
      {t('staff.unverified')}
    </span>
  ) : null;
  const genderKey = row.gender ? GENDER_KEY[row.gender] : undefined;
  const branches = (row.branches ?? []).map((b) => (lang === 'en' ? (b.name_en ?? b.name_he) : b.name_he)).join(', ');
  const read: [string, string, ReactNode][] = [
    ['access', t('staff.access.label'), row.access === 'off' ? t('staff.access.offTag') : t('staff.access.onValue')],
    ['roles', t('staff.roles'), <RoleLine key="roles" roles={sortRoles(row.roles)} word={word} />],
    [
      'phone',
      t('staff.phone'),
      <span key="phone" className="st-phone-line">
        {ltr(row.phone_e164 ? formatPhone(row.phone_e164) : null)}
        {unverified}
      </span>,
    ],
    ['name-he', t('names.he'), text(row.name_he)],
    ['name-en', t('names.en'), text(row.name_en)],
    ['gender', t('details.gender'), genderKey ? t(genderKey) : empty],
    ['birth', t('details.birthDate'), text(row.birth_date ? dates.long(parseDay(row.birth_date)) : null)],
    ['started', t('staff.startedOn'), text(row.started_on ? dates.long(parseDay(row.started_on)) : null)],
    ['address', t('details.homeAddress'), text(addressLine(row.home_address, lang))],
    ['email', t('details.email'), ltr(row.email)],
    ['branches', t('staff.branches'), text(branches)],
  ];
  const readField = (key: string) => {
    const [, label, value] = read.find((f) => f[0] === key)!;
    return (
      <>
        <dt className="st-field-label">{label}</dt>
        <dd className="st-field-value">{value}</dd>
      </>
    );
  };
  const todayDay = todayLocal().toString();
  // Edit mode: the same eleven slots in the same order, an input (or a guarded control) where the text was; null keeps the text.
  const editSlot = (key: string): ReactNode => {
    if (!edit) return null;
    const f = edit.form;
    switch (key) {
      case 'access':
        return edit.accessControl || edit.signOutControl ? (
          <>
            {edit.accessControl ?? <dl className="st-field-read">{readField('access')}</dl>}
            {edit.signOutControl ? <div className="st-field-extra">{edit.signOutControl}</div> : null}
          </>
        ) : null;
      case 'roles':
        return edit.rolesControl ? (
          <>
            <dl className="st-field-read">{readField('roles')}</dl>
            <div className="st-field-extra">{edit.rolesControl}</div>
          </>
        ) : null;
      case 'phone':
        return edit.canPhone ? (
          <>
            <TextField
              label={t('staff.phone')}
              data-testid="staff-phone"
              type="tel"
              dir="ltr"
              autoComplete="off"
              inputMode="tel"
              value={f.phone}
              onChange={(e) => f.onPhone(e.target.value)}
              {...(edit.phoneError ? { error: edit.phoneError } : {})}
            />
            {unverified}
          </>
        ) : null;
      case 'name-he':
        return (
          <TextField
            label={t('names.he')}
            data-testid="edit-names-he"
            dir="rtl"
            autoComplete="off"
            maxLength={NAME_MAX}
            value={f.nameHe}
            required={f.nameEn.trim() === ''}
            onChange={(e) => f.onHe(e.target.value)}
            {...(f.shown?.heError ? { error: t(f.shown.heError) } : {})}
          />
        );
      case 'name-en':
        return (
          <>
            <TextField
              label={t('names.en')}
              data-testid="edit-names-en"
              dir="ltr"
              autoComplete="off"
              maxLength={NAME_MAX}
              value={f.nameEn}
              required={f.nameHe.trim() === ''}
              onChange={(e) => f.onEn(e.target.value)}
              {...(f.shown?.enError ? { error: t(f.shown.enError) } : {})}
            />
            {f.shown?.missing ? (
              <p className="field-error" data-testid="names-missing" role="alert">
                {t('names.oneRequired')}
              </p>
            ) : null}
          </>
        );
      case 'gender':
        return <GenderChips testIdPrefix="edit-details" gender={f.gender} onGender={f.onGender} />;
      case 'birth':
        return <DateField label={t('details.birthDate')} testId="edit-details-birth-date" max={todayDay} value={f.birth} onChange={f.onBirth} error={f.birthError} />;
      case 'started':
        return (
          <DateField
            label={t('staff.startedOn')}
            testId="edit-details-started-on"
            min={START_DATE_MIN}
            max={latestStartDate(todayDay)}
            value={f.started}
            onChange={f.onStarted}
            error={f.startedError}
          />
        );
      case 'address':
        return edit.contact ? (
          <HomeAddressFields value={f.address} onChange={f.onAddress} localities={f.localities} errors={f.addressErrs} testIdPrefix="staff-address" />
        ) : null;
      case 'email':
        return edit.contact ? (
          <TextField
            label={t('details.email')}
            data-testid="staff-email"
            type="email"
            dir="ltr"
            autoComplete="off"
            value={f.email}
            onChange={(e) => f.onEmail(e.target.value)}
            {...(f.emailError ? { error: t(f.emailError) } : {})}
          />
        ) : null;
      default:
        return null;
    }
  };
  // D516: the server leaves out the email, home address and birth date of a person who outranks the viewer; draw no field for them.
  const keys = read.map((f) => f[0]).filter((k) => !(row.details_hidden === true && (k === 'email' || k === 'address' || k === 'birth')));
  return (
    <div className="st-panel" id={id} data-testid="staff-row-open">
      <div className="st-panel-top">
        <button type="button" className="st-panel-head" data-testid="staff-panel-head" aria-expanded="true" aria-controls={bodyId} onClick={onCollapse}>
          {/* D432: kept on the PC unless the card or the picture is hidden. The full picture, not the small rendition. */}
          <span className="st-panel-photo" data-testid="staff-panel-photo">
            <RemoteImage
              media={row.photo ?? null}
              keep={row.photo_hidden !== true}
              alt=""
              fallback={<Avatar name={row.display_name} size={96} />}
              onExpired={onPhotoExpired}
            />
          </span>
          <span className="st-panel-who">
            <span className="st-name">
              <span className="st-num">{t('staff.number', { number: row.staff_number })}</span> {row.display_name}
              {own ? <span className="st-you"> {t('staff.you')}</span> : null}
              {row.access === 'off' ? <span className="st-off-tag" data-testid="staff-off-tag">{t('staff.access.offTag')}</span> : null}
            </span>
            <span className="st-meta">
              <RoleLine roles={sortRoles(row.roles)} word={word} trailing={tenureLine} />
            </span>
          </span>
        </button>
        {canEdit && !edit ? (
          <span className="st-panel-pencil">
            <EditButton label={t('details.edit')} data-testid="staff-edit" onClick={onEdit} />
          </span>
        ) : null}
      </div>
      <div id={bodyId}>
        {edit ? (
          <div className="st-fields st-fields-edit">
            {keys.map((key) => {
              const slot = editSlot(key);
              return (
                <div key={key} className="st-field" data-testid={`staff-field-${key}`}>
                  {slot ?? <dl className="st-field-read">{readField(key)}</dl>}
                </div>
              );
            })}
          </div>
        ) : (
          <dl className="st-fields">
            {keys.map((key) => (
              <div key={key} className="st-field" data-testid={`staff-field-${key}`}>
                {readField(key)}
              </div>
            ))}
          </dl>
        )}
        {edit ? (
          <div className="st-edit-foot">
            {edit.failure ? <Banner tone="danger">{edit.failure}</Banner> : null}
            <div className="st-edit-actions">
              <Button variant="quiet" data-testid="staff-cancel" disabled={edit.form.pending} onClick={edit.onCancel}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" icon="save" data-testid="staff-save" busy={edit.form.pending} disabled={!edit.form.dirty} onClick={edit.onSave}>
                {t('cardEdit.save')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
