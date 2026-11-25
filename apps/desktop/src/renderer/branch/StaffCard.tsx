import type { Certificate, SocialLink, StaffCard as Card } from '@omni/api-contract';
import { formatPhone } from '@omni/client-core';
import type { StringKey } from '@omni/strings';
import type { ReactNode } from 'react';
import { useLocale } from '../app/Providers';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import { RoleLine } from '../ui/RoleWord';
import { WhatsAppLink } from '../ui/WhatsAppButton';
import { RemoteImage } from '../ui/RemoteImage';
import { CopyButton } from './CopyButton';

/** Who is looking: the card's owner (even when acting as manager), a manager, or anyone else. */
export type CardViewer = 'other' | 'owner' | 'manager';

const KNOWN = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'website'];

/** A small "hidden" mark: the word as well as the shape, so the state is not carried by colour alone. */
function HiddenBadge() {
  const { t } = useLocale();
  return (
    <span className="sc-hidden" data-testid="hidden-badge">
      {t('card.hidden')}
    </span>
  );
}

function Links({ links }: { links: SocialLink[] }) {
  const { t } = useLocale();
  if (links.length === 0) return null;
  return (
    <section className="sc-section">
      <h3 className="br-subtitle">{t('card.links')}</h3>
      <ul className="sc-links">
        {links.map((l) => {
          const name = KNOWN.includes(l.platform) ? t(`card.platform.${l.platform}` as StringKey) : l.platform;
          return (
            <li key={l.platform} data-testid={`social-${l.platform}`}>
              {l.platform === 'website' ? (
                // A website can be any address, so main does not open it from a click (isExternalHref); the address is
                // shown as text to copy instead.
                <>
                  <span>{name}</span>
                  <bdi dir="ltr" className="sc-url">
                    {l.url}
                  </bdi>
                  <CopyButton text={l.url} />
                </>
              ) : (
                <a className="btn btn-secondary" href={l.url} target="_blank" rel="noreferrer">
                  {name}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Certificates({
  items,
  showHidden,
  cardHidden,
  onOpen,
  onImageExpired,
}: {
  items: Certificate[];
  showHidden: boolean;
  /** The card itself is hidden (owner and managers only): none of its pictures are kept on the PC. */
  cardHidden: boolean;
  onOpen: (c: Certificate) => void;
  onImageExpired: () => void;
}) {
  const { t } = useLocale();
  if (items.length === 0) return null;
  return (
    <section className="sc-section">
      <h3 className="br-subtitle">{t('card.certificates')}</h3>
      <ul className="sc-certs">
        {items.map((c) => (
          <li key={c.id}>
            <button type="button" className="sc-cert" data-testid={`certificate-${c.id}`} aria-label={c.title} onClick={() => onOpen(c)}>
              <span className="sc-cert-preview">
                <RemoteImage media={c.preview} keep={!cardHidden && c.hidden !== true} alt="" fallback={null} onExpired={onImageExpired} />
              </span>
              <span className="sc-cert-title">{c.title}</span>
            </button>
            {showHidden && c.hidden ? <HiddenBadge /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A staff card: background, round photo, name and roles, bio, phone, links and certificates (the phone's `CardView`).
 * Owners and managers also see which items are hidden; they get the Edit button and managers the visibility one
 * (ruling 11). The buttons only report; `BranchDialogs` is the seam that opens the editors.
 */
export function StaffCard({
  card,
  viewer,
  onBack,
  onEdit,
  onManage,
  onOpenCertificate,
  onImageExpired,
  children,
}: {
  card: Card;
  viewer: CardViewer;
  onBack: () => void;
  onEdit: () => void;
  onManage: () => void;
  onOpenCertificate: (c: Certificate) => void;
  onImageExpired: () => void;
  /** A failure banner from the page, shown under the header. */
  children?: ReactNode;
}) {
  const { t } = useLocale();
  const privileged = viewer !== 'other';
  const roles = card.roles.filter((r) => r === 'trainer' || r === 'consultant');
  return (
    <article className="sc" data-testid="staff-card">
      <header className="sc-head">
        <Button variant="quiet" onClick={onBack}>
          {t('branch.title')}
        </Button>
        <div className="sc-actions">
          {viewer === 'manager' ? <Button onClick={onManage}>{t('card.manage')}</Button> : null}
          {privileged ? <EditButton label={t('card.edit')} onClick={onEdit} /> : null}
        </div>
      </header>
      {children}
      <div className="sc-hero" data-testid="card-hero">
        <RemoteImage media={card.background} keep={card.hidden !== true && card.background_hidden !== true} alt="" fallback={null} onExpired={onImageExpired} />
      </div>
      {privileged && card.background_hidden ? <HiddenBadge /> : null}
      <div className="sc-identity">
        <span className="sc-photo" data-testid="card-photo">
          <RemoteImage media={card.photo} variant="small" keep={card.hidden !== true && card.photo_hidden !== true} alt={card.display_name} fallback={<Avatar name={card.display_name} size={96} />} onExpired={onImageExpired} />
        </span>
        <h2 className="sc-name">{card.display_name}</h2>
        {roles.length > 0 ? (
          <p className="sc-roles">
            <RoleLine roles={roles} word={(r) => t(r === 'trainer' ? 'team.role.trainer' : 'team.role.consultant')} />
          </p>
        ) : null}
        {privileged && card.hidden ? <HiddenBadge /> : null}
        {privileged && card.photo_hidden ? <HiddenBadge /> : null}
      </div>
      {card.bio ? <p className="sc-bio">{card.bio}</p> : null}
      {card.phone ? (
        <div className="sc-phone">
          <bdi dir="ltr" className="ca-number">
            {formatPhone(card.phone.e164)}
          </bdi>
          <CopyButton text={card.phone.e164} />
          <WhatsAppLink href={card.phone.whatsapp_url}>{t('card.whatsapp')}</WhatsAppLink>
        </div>
      ) : null}
      <Links links={card.social_links} />
      <Certificates items={card.certificates} showHidden={privileged} cardHidden={card.hidden === true} onOpen={onOpenCertificate} onImageExpired={onImageExpired} />
    </article>
  );
}
