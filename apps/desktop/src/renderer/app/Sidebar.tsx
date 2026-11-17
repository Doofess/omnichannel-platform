import { useT } from './Providers';
import { TitleIcon } from '../ui/TitleIcon';
import { TodayCalendarIcon, useTodayDay } from '../ui/TodayCalendarIcon';
import { SECTION_ICON, SECTION_LABEL, sectionsFor, type Section } from './routes';

const MAX_BADGE = 99;

export function Sidebar({
  section,
  onSection,
  unread = 0,
  requestsOpen = 0,
  requests = false,
  sales = false,
  desk = false,
  staff = false,
  role,
}: {
  section: Section;
  onSection: (s: Section) => void;
  unread?: number | undefined;
  /** Open requests the acting role may decide: the badge on Requests. */
  requestsOpen?: number | undefined;
  /** The acting role holds a request permission: Requests shows. */
  requests?: boolean | undefined;
  /** The acting role may see sales (monthly totals or the price list): Sales shows. */
  sales?: boolean | undefined;
  /** The acting role holds members.desk_verify: Home (the desk) shows. */
  desk?: boolean | undefined;
  /** The acting role holds staff.admin: Staff shows. */
  staff?: boolean | undefined;
  /** The acting role: it decides which sections show. */
  role?: string | null | undefined;
}) {
  const t = useT();
  const today = useTodayDay();
  return (
    <aside className="sidebar">
      {/* Windows draws the caption buttons on the right; in Hebrew that is this column, so shell.css reserves room. */}
      <div className="sidebar-head" />
      <nav className="nav" aria-label={t('shell.nav.label')}>
        {sectionsFor(role, { requests, sales, desk, staff }).map((s) => (
          <button
            key={s}
            type="button"
            className="nav-item"
            aria-current={s === section ? 'page' : undefined}
            onClick={() => onSection(s)}
          >
            {s === 'calendar' ? <TodayCalendarIcon day={today} /> : <TitleIcon name={SECTION_ICON[s]} />}
            <span className="nav-label">{t(SECTION_LABEL[s])}</span>
            {s === 'inbox' && unread > 0 ? (
              <span className="badge" aria-label={t('shell.unread', { n: unread })}>
                {unread > MAX_BADGE ? `${MAX_BADGE}+` : unread}
              </span>
            ) : null}
            {s === 'requests' && requestsOpen > 0 ? (
              <span className="badge" aria-label={t('requests.openCount', { n: requestsOpen })}>
                {requestsOpen > MAX_BADGE ? `${MAX_BADGE}+` : requestsOpen}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
    </aside>
  );
}
