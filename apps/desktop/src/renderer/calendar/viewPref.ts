import { useCallback, useState } from 'react';

export type View = 'day' | 'week' | 'month' | 'list';
const VIEWS: readonly View[] = ['day', 'week', 'month', 'list'];

const KEY = 'omni.calendarView.';
/** The desktop grid was built week-first (plan 23), so week is the first view, unlike the phone's day. */
const DEFAULT_VIEW: View = 'week';
const isView = (v: unknown): v is View => VIEWS.includes(v as View);

// Storage can be blocked or missing (privacy settings, a locked profile); the choice then lasts for this run only.
function read(accountId: string): View | null {
  try {
    const v = localStorage.getItem(KEY + accountId);
    return isView(v) ? v : null;
  } catch {
    return null;
  }
}
function write(accountId: string, view: View): void {
  try {
    localStorage.setItem(KEY + accountId, view);
  } catch {
    // The choice still applies for this run.
  }
}

/**
 * The calendar view this account last chose on this PC. An unknown stored value (say from a later version) or a
 * storage failure gives week. Without an account id nothing is stored. Opening a day from the week or the month is not
 * a choice and does not pass through here.
 */
export function useCalendarView(accountId: string | undefined): [View, (v: View) => void] {
  const [choice, setChoice] = useState<{ accountId: string | undefined; view: View | null }>(() => ({
    accountId,
    view: accountId === undefined ? null : read(accountId),
  }));
  const stored = choice.accountId === accountId ? choice.view : accountId === undefined ? null : read(accountId);
  const set = useCallback(
    (v: View) => {
      setChoice({ accountId, view: v });
      if (accountId !== undefined) write(accountId, v);
    },
    [accountId],
  );
  return [stored ?? DEFAULT_VIEW, set];
}
