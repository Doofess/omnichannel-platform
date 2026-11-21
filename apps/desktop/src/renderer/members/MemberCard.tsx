import type { MediaRef, Member, MemberPhotoList } from '@omni/api-contract';
import { workoutLine, type Credit, type WorkoutPart } from '@omni/client-core/details';
import { formatPhone } from '@omni/client-core';
import { Fragment } from 'react';
import { useLocale } from '../app/Providers';
import { Icon } from '../ui/Icon';
import { RemoteImage } from '../ui/RemoteImage';

export type MemberPhotoEntry = MemberPhotoList['data'][number];

const creditOf = (c: Member['credit']): Credit | null => (c ? { available: c.available, expired_unused: c.expired_unused, bought: c.bought } : null);

/** The link as the picture cache's key: the object path without the signature, so a re-signed link is the same picture. */
const photoRef = (p: MemberPhotoEntry): MediaRef => ({
  media_id: `${p.member_id}:${p.url.split('?')[0]}`,
  url: p.url,
  small_url: p.small_url,
  expires_at: p.expires_at,
  content_type: 'image/jpeg',
  byte_size: 0,
});

/**
 * The content of one member row (D471): the round photo (the user icon when there is none), then the name, the activity
 * badge and the gender icon, then the age and the workout line. The row element and its keyboard behaviour stay with
 * the list. A part that needs renewing is bold and in the danger tone, so it never stands out by colour alone.
 */
export function MemberCard({ member: m, photo, onPhotoExpired }: { member: Member; photo: MemberPhotoEntry | undefined; onPhotoExpired?: (() => void) | undefined }) {
  const { t, tAbout } = useLocale();
  const parts = workoutLine(creditOf(m.credit), creditOf(m.couples_credit));
  const gender = m.gender === 'male' || m.gender === 'female' ? m.gender : null;
  const partText = (p: WorkoutPart) =>
    p.state === 'renew' ? t(p.kind === 'personal' ? 'memberCard.personalRenew' : 'memberCard.couplesRenew') : t(p.kind === 'personal' ? 'memberCard.personal' : 'memberCard.couples', { n: p.n });
  const fallback = <Icon name="user" size={22} />;
  return (
    <>
      <span className="ml-photo" data-testid="member-card-photo" aria-hidden="true">
        {photo ? <RemoteImage media={photoRef(photo)} variant="small" alt="" fallback={fallback} onExpired={onPhotoExpired} className="ml-photo-img" /> : fallback}
      </span>
      <span className="ml-head">
        <span className="ml-name">{m.display_name}</span>
        <span className={m.active ? 'mp-badge mp-badge-active' : 'mp-badge mp-badge-inactive'}>{tAbout(m.form_of_address, m.active ? 'member.badgeActive' : 'member.badgeInactive')}</span>
        {gender ? (
          <span className="ml-gender" role="img" aria-label={t(`gender.${gender}`)} data-testid={`member-card-gender-${gender}`}>
            <Icon name={`gender-${gender}`} size={18} />
          </span>
        ) : null}
        <bdi dir="ltr" className="ml-phone">
          {formatPhone(m.phone_e164)}
        </bdi>
      </span>
      {m.age != null || parts.length > 0 ? (
        <span className="ml-sub">
          {m.age != null ? <span data-testid="member-card-age">{t('memberCard.age', { n: m.age })}</span> : null}
          {m.age != null && parts.length > 0 ? ' · ' : null}
          {parts.length > 0 ? (
            <span data-testid="member-card-workouts">
              {parts.map((p, i) => (
                <Fragment key={p.kind}>
                  {i > 0 ? ' · ' : null}
                  {p.state === 'renew' ? <strong className="ml-renew">{partText(p)}</strong> : partText(p)}
                </Fragment>
              ))}
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );
}
