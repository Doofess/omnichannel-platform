import type { StringKey } from '@omni/strings';
import { useErrorText } from '../auth/errors';
import { useLocale } from '../i18n/LocaleProvider';

// Two skip reasons are standing-time-only codes with no entry in the API error table.
const OWN_COPY = ['MEMBER_OVERLAP', 'TYPE_DISABLED'];

/** Words for the reason code of a skipped occurrence: its own copy, otherwise the shared error text. */
export function useSkipText(): (code: string | undefined) => string {
  const { t } = useLocale();
  const errorText = useErrorText();
  return (code) => {
    if (code && OWN_COPY.includes(code)) return t(`standing.skip.${code}` as StringKey);
    return errorText(code ?? 'UNKNOWN');
  };
}
