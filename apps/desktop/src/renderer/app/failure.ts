import { errorMessage, formFor } from '@omni/strings';
import type { BridgeProblem, BridgeResult } from '../../shared/bridge';
import { useLocale } from './Providers';

/** `problem` keeps the whole answer so a dialog can read `overlapConfirmation`, `currentVersion` and the like. */
export type Failure = { kind: 'network' } | { kind: 'problem'; code: string; problem: BridgeProblem } | { kind: 'other' };

/** What a non-ok bridge result means for the screen; null for an ok one. */
export function failureOf(r: BridgeResult<unknown>): Failure | null {
  if (r.ok) return null;
  if ('network' in r) return { kind: 'network' };
  if ('problem' in r) return { kind: 'problem', code: r.problem.code, problem: r.problem };
  return { kind: 'other' };
}

/** The user-facing sentence for a failure, in the user's language. Never shows server text or codes. */
export function useFailureText(): (f: Failure) => string {
  const { lang, t } = useLocale();
  return (f) => {
    if (f.kind === 'network') return t('common.networkError');
    if (f.kind === 'problem') {
      try {
        const text = errorMessage(f.code as Parameters<typeof errorMessage>[0], { lang, form: formFor(null) });
        if (typeof text === 'string' && text.length > 0) return text;
      } catch {
        // A code this build has no copy for falls through to the generic message.
      }
    }
    return t('common.unexpectedError');
  };
}
