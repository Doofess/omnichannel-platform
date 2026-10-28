import type { StringKey } from '@omni/strings';
import { ownSkipKey } from '@omni/client-core/standing';
import { useErrorText } from '../auth/errors';
import { useLocale } from '../i18n/LocaleProvider';

/**
 * Words for the reason code of a skipped occurrence: its own copy, otherwise the shared error text. The skip copy
 * names the member, so it takes the member's form of address.
 */
export function useSkipText(): (code: string | undefined, memberForm?: string | null) => string {
  const { tAbout } = useLocale();
  const errorText = useErrorText();
  return (code, memberForm) => {
    const own = ownSkipKey(code);
    if (own) return tAbout(memberForm, own as StringKey);
    return errorText(code ?? 'UNKNOWN');
  };
}
