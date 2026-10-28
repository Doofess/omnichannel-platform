import type { Appointment } from '@omni/api-contract';
import { useFailureText, type Failure } from '../app/failure';
import { Banner } from '../ui/Banner';
import { Spinner } from '../ui/Spinner';

export type ActionName = Appointment['allowed_actions'][number];

/** Whether the server's fresh answer lets this viewer do `action` now. The row on the calendar never decides it. */
export const mayDo = (fresh: Appointment | null, action: ActionName): fresh is Appointment => fresh !== null && fresh.allowed_actions.includes(action);

/**
 * What a write dialog shows instead of its form until the re-read has answered and allowed the action: a spinner, the
 * read's failure, or "not allowed". With a stale copy on screen, a later failed re-read still shows its failure here.
 */
export function FreshNotice({ fresh, failure, action }: { fresh: Appointment | null; failure: Failure | null; action: ActionName }) {
  const failureText = useFailureText();
  if (failure) return <Banner tone="danger">{failureText(failure)}</Banner>;
  if (fresh === null) return <Spinner />;
  if (!mayDo(fresh, action)) {
    return <Banner tone="danger">{failureText({ kind: 'problem', code: 'FORBIDDEN', problem: { status: 403, code: 'FORBIDDEN', fieldErrors: [] } })}</Banner>;
  }
  return null;
}
