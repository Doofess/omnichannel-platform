import { describe, expect, it } from 'vitest';
import activityCss from '../../src/renderer/activity/activity.css?raw';
import appointmentsCss from '../../src/renderer/appointments/appointments.css?raw';
import calendarCss from '../../src/renderer/calendar/calendar.css?raw';
import inboxCss from '../../src/renderer/inbox/inbox.css?raw';
import uiCss from '../../src/renderer/ui/ui.css?raw';
import updateCss from '../../src/renderer/update/update.css?raw';

const SHEETS: Record<string, string> = {
  'activity/activity.css': activityCss,
  'appointments/appointments.css': appointmentsCss,
  'calendar/calendar.css': calendarCss,
  'inbox/inbox.css': inboxCss,
  'ui/ui.css': uiCss,
  'update/update.css': updateCss,
};
const css = (file: string): string => {
  const text = SHEETS[file];
  if (text === undefined) throw new Error('no style sheet ' + file);
  return text.split(String.fromCharCode(13)).join('');
};

/** The declaration block of the first rule whose selector list ends with `selector` (comments removed). */
function block(file: string, selector: string): string {
  const text = css(file).replace(/\/\*[\s\S]*?\*\//g, '');
  const at = text.indexOf(selector + ' {');
  if (at < 0) throw new Error('no rule ' + selector + ' in ' + file);
  const start = text.indexOf('{', at);
  return text.slice(start + 1, text.indexOf('}', start));
}

describe('yellow buttons take the soft tone (S21, D533)', () => {
  const buttons: Array<[string, string]> = [
    ['ui/ui.css', '.btn-primary'],
    ['calendar/calendar.css', '.cal-iconbtn,\n.cal-today'],
    ['update/update.css', '.update-icon'],
  ];
  it.each(buttons)('%s %s fills with the soft tone', (file, selector) => {
    const b = block(file, selector);
    expect(b).toContain('background: var(--accent-soft)');
    expect(b).toContain('color: var(--on-accent-soft)');
    expect(b).not.toMatch(/var\(--accent\)/);
  });

  it('hover states derive from the soft fill, not from the bright accent', () => {
    for (const f of ['ui/ui.css', 'calendar/calendar.css', 'update/update.css']) {
      expect(css(f)).not.toMatch(/color-mix\(in oklch, var\(--accent\), black/);
      expect(css(f)).toMatch(/color-mix\(in oklch, var\(--accent-soft\), var\(--on-accent-soft\) 8%\)/);
    }
  });

  it('marks keep the bright accent', () => {
    const marks: Array<[string, string]> = [
      ['activity/activity.css', ".act-chip[aria-pressed='true']"],
      ['appointments/appointments.css', ".week-day[aria-pressed='true']"],
      ['appointments/appointments.css', ".time-chip[aria-pressed='true']"],
      ['appointments/appointments.css', ".chip[aria-pressed='true']"],
      ['calendar/calendar.css', '.tg-daynum-today'],
      ['calendar/calendar.css', '.tg-cursor'],
      ['calendar/calendar.css', '.tg-ghost-chip'],
      ['inbox/inbox.css', '.inbox-unread'],
      ['ui/ui.css', '.feedback-mark'],
    ];
    for (const [file, selector] of marks) {
      expect(block(file, selector), `${file} ${selector}`).toContain('background: var(--accent)');
    }
  });
});
