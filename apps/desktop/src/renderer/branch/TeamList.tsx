import type { TeamMember } from '@omni/api-contract';
import { useMemo } from 'react';
import { useLocale } from '../app/Providers';
import { Avatar } from '../ui/Avatar';
import { RemoteImage } from '../ui/RemoteImage';
import { RoleLine } from '../ui/RoleWord';

/** The team, one row per member, sorted by name in the app language (the phone's `TeamList`). */
export function TeamList({
  members,
  selectedId,
  onOpen,
  onImageExpired,
}: {
  members: TeamMember[];
  selectedId: string | null;
  onOpen: (staffId: string) => void;
  onImageExpired?: (() => void) | undefined;
}) {
  const { t, lang } = useLocale();
  const sorted = useMemo(() => {
    const collator = new Intl.Collator(lang);
    return members.slice().sort((a, b) => collator.compare(a.display_name, b.display_name));
  }, [members, lang]);
  const teamRoles = (m: TeamMember) => m.roles.filter((r) => r === 'trainer' || r === 'consultant');
  const roleWord = (r: string) => t(r === 'trainer' ? 'team.role.trainer' : 'team.role.consultant');
  return (
    <div className="tl">
      <h2 className="br-subtitle">{t('team.title')}</h2>
      {sorted.length === 0 ? <p className="appt-note">{t('team.empty')}</p> : null}
      <ul className="tl-list">
        {sorted.map((m) => (
          <li key={m.staff_id}>
            <button
              type="button"
              className="tl-row"
              data-testid={`team-row-${m.staff_id}`}
              aria-current={m.staff_id === selectedId ? 'true' : undefined}
              onClick={() => onOpen(m.staff_id)}
            >
              <span className="tl-photo">
                {/* D432: kept on the PC unless the owner/manager marks say the card or the photo is hidden. */}
                <RemoteImage media={m.photo} variant="small" keep={m.hidden !== true && m.photo_hidden !== true} alt="" fallback={<Avatar name={m.display_name} size={44} />} onExpired={onImageExpired} />
              </span>
              <span className="tl-name">{m.display_name}</span>
              <span className="tl-role"><RoleLine roles={teamRoles(m)} word={roleWord} /></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
