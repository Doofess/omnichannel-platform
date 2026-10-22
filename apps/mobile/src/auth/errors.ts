import type { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import { useLocale } from '../i18n/LocaleProvider';

// Duck-typed on `name`: the checks hold across duplicated module instances and mocks.
export const isApiProblem = (e: unknown): e is ApiProblem =>
  e instanceof Error && e.name === 'ApiProblem' && typeof (e as { code?: unknown }).code === 'string';
export const isNetworkError = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && ['ApiNetworkError', 'AuthRetryableFetchError'].includes((e as { name?: string }).name ?? '');
export const isRateLimited = (e: unknown): e is ApiProblem => isApiProblem(e) && e.code === 'RATE_LIMITED';

/** Seconds a rate-limited caller must wait: the server's `retry_after_seconds`, otherwise 60. */
export const retryAfter = (e: ApiProblem): number =>
  e.retryAfterSeconds !== undefined && e.retryAfterSeconds > 0 ? Math.ceil(e.retryAfterSeconds) : 60;

/**
 * Turns anything a screen caught into text in the user's language and form of address. A string is an API error
 * code. Messages never include server text, codes or tokens.
 */
export function useErrorText(): (error: unknown) => string {
  const { lang, form, t } = useLocale();
  return (error) => {
    const code = typeof error === 'string' ? error : isApiProblem(error) ? error.code : null;
    if (code) {
      try {
        const text = errorMessage(code as Parameters<typeof errorMessage>[0], { lang, form });
        if (typeof text === 'string' && text.length > 0) return text;
      } catch {
        // A code this build has no copy for falls through to the generic message.
      }
    } else if (isNetworkError(error)) {
      return t('common.networkError');
    } else if (error instanceof Error && error.name.startsWith('Auth')) {
      return errorMessage('AUTH_FLOW_FAILED', { lang, form });
    }
    return t('common.unexpectedError');
  };
}
