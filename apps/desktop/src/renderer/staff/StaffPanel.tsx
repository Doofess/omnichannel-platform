import type { StringKey } from '@omni/strings';
import { formatPhone } from '@omni/client-core';
import { tenure } from '@omni/client-core/details';
import { sortRoles } from '@omni/client-core/staff';
import type { StaffRow } from '@omni/api-contract';
import type { ReactNode } from 'react';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import { parseDay } from '../members/standingText';
import { Avatar } from '../ui/Avatar';
import { EditButton } from '../ui/EditButton';
import { RemoteImage } from '../ui/RemoteImage';
import { RoleLine } from '../ui/RoleWord';
import { addressLine } from './addressLine';
import { tenureText } from './tenure';

const GENDER_KEY: Record<string, StringKey> = {
  male: 'gender.male',
  female: 'gender.female',
  other: 'gender.other',
  prefer_not_to_say: 'gender.preferNotToSay',
};

/**
 * The open staff card, read view (S06, D512): the heading (the round photo at the top middle, then name, roles and tenure;
 * pressing it collapses the card), the pencil at the end of the heading row (only when the viewer may edit the person), and
 * the person's details as plain selectable text under their labels. `children` are the controls that sit under the fields.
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
  children,
}: {
  row: StaffRow;
  own: boolean;
  canEdit: boolean;
  today: string;
  id: string;
  onCollapse: () => void;
  onEdit: () => void;
  onPhotoExpired: () => void;
  children?: ReactNode;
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
  const genderKey = row.gender ? GENDER_KEY[row.gender] : undefined;
  const branches = (row.branches ?? []).map((b) => (lang === 'en' ? (b.name_en ?? b.name_he) : b.name_he)).join(', ');
  const fields: [string, string, ReactNode][] = [
    ['access', t('staff.access.label'), row.access === 'off' ? t('staff.access.offTag') : t('staff.access.onValue')],
    ['roles', t('staff.roles'), <RoleLine key="roles" roles={sortRoles(row.roles)} word={word} />],
    ['phone', t('staff.phone'), ltr(row.phone_e164 ? formatPhone(row.phone_e164) : null)],
    ['name-he', t('names.he'), text(row.name_he)],
    ['name-en', t('names.en'), text(row.name_en)],
    ['gender', t('details.gender'), genderKey ? t(genderKey) : empty],
    ['birth', t('details.birthDate'), text(row.birth_date ? dates.long(parseDay(row.birth_date)) : null)],
    ['started', t('staff.startedOn'), text(row.started_on ? dates.long(parseDay(row.started_on)) : null)],
    ['address', t('details.homeAddress'), text(addressLine(row.home_address, lang))],
    ['email', t('details.email'), ltr(row.email)],
    ['branches', t('staff.branches'), text(branches)],
  ];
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
              {row.state === 'invited' ? <span className="st-invited"> · {t('staff.invited')}</span> : null}
            </span>
          </span>
        </button>
        {canEdit ? (
          <span className="st-panel-pencil">
            <EditButton label={t('details.edit')} data-testid="staff-edit" onClick={onEdit} />
          </span>
        ) : null}
      </div>
      <div id={bodyId}>
        <dl className="st-fields">
          {fields.map(([key, label, value]) => (
            <div key={key} className="st-field" data-testid={`staff-field-${key}`}>
              <dt className="st-field-label">{label}</dt>
              <dd className="st-field-value">{value}</dd>
            </div>
          ))}
        </dl>
        {children}
      </div>
    </div>
  );
}
