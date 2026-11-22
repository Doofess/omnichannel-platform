import type { Member } from '@omni/api-contract';
import type { StringKey } from '@omni/strings';
import { formatSlot } from '@omni/client-core';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useDateText } from '../calendar/dates';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EditButton } from '../ui/EditButton';
import type { MemberAction } from './MemberDialogs';
import { parseDay, useSkippedLine } from './standingText';
import type { useStanding } from './useMember';

const SKIPS_SHOWN = 5;
const NEXT_SHOWN = 4;

/**
 * The member's standing weekly times (phone `StandingSection`, ruling 6): the series of the current trainer's profile
 * that name this member (also as partner), active ones first, stopped ones labelled. Shown, and requested, only to a
 * manager and to the member's own trainer (Review Focus 4, D188). Each active series lists its next booked dates and
 * its skipped ones; the buttons only set the open action, and `MemberDialogs` renders the dialog.
 */
export function StandingSection({
  member,
  standing,
  onAsk,
}: {
  member: Member;
  standing: ReturnType<typeof useStanding>;
  onAsk: (action: MemberAction) => void;
}) {
  const { t } = useLocale();
  const dates = useDateText();
  const failureText = useFailureText();
  const skippedLine = useSkippedLine(member.form_of_address);
  if (!standing.allowed) return null;

  const mine = (standing.series ?? []).filter((s) => s.member_id === member.id || s.partner_member_id === member.id);
  const ordered = [...mine.filter((s) => s.state === 'active'), ...mine.filter((s) => s.state !== 'active')];
  return (
    <section className="mp-section" data-testid="section-standing">
      <h3 className="mp-title">{t('standing.title')}</h3>
      {standing.failure ? <Banner tone="danger">{failureText(standing.failure)}</Banner> : null}
      {standing.series && ordered.length === 0 ? <p className="appt-note">{t('standing.none')}</p> : null}
      {ordered.map((s) => {
        const active = s.state === 'active';
        const occ = s.occurrences ?? [];
        const skipped = occ.filter((o) => o.outcome === 'skipped').slice(0, SKIPS_SHOWN);
        // The dates come as the server sends them (Jerusalem wall time): never built from the PC's clock or zone.
        const next = occ
          .filter((o) => o.outcome === 'booked' && o.appointment_status !== 'cancelled')
          .sort((a, b) => `${a.local_date} ${a.local_time}`.localeCompare(`${b.local_date} ${b.local_time}`))
          .slice(0, NEXT_SHOWN);
        return (
          <div key={s.id} className="mp-block" data-testid={`series-${s.id}`}>
            {!active ? <p className="mp-line mp-stopped">{t('standing.stopped')}</p> : null}
            {s.slots.map((sl, i) =>
              i === 0 && active ? (
                <div key={sl.id} className="mp-first">
                  <p className="mp-line">
                    <bdi>{formatSlot<StringKey>(sl, t)}</bdi>
                  </p>
                  <EditButton label={t('standing.edit')} onClick={() => onAsk({ kind: 'editSeries', series: s })} />
                </div>
              ) : (
                <p key={sl.id} className="mp-line">
                  <bdi>{formatSlot<StringKey>(sl, t)}</bdi>
                </p>
              ),
            )}
            {active && next.length > 0 ? (
              <div className="mp-next">
                <p className="appt-note">{t('standing.next')}</p>
                <ul className="mp-next-list">
                  {next.map((o) => (
                    <li key={`${o.local_date}-${o.local_time}`} data-date={o.local_date}>
                      {dates.day(parseDay(o.local_date))} <bdi dir="ltr">{o.local_time}</bdi>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {skipped.map((o) => (
              <p key={`${o.local_date}-${o.local_time}`} className="appt-note">
                {skippedLine(o)}
              </p>
            ))}
            {active ? (
              <div className="mp-row">
                <Button variant="danger" onClick={() => onAsk({ kind: 'stopSeries', series: s })}>
                  {t('standing.stop')}
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
      {member.bookable ? <Button icon="add" onClick={() => onAsk({ kind: 'addStanding' })}>{t('standing.add')}</Button> : null}
    </section>
  );
}
