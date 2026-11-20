/**
 * The E.164 prefix that a phone typed in the local form stands for (issue 142). Spaces and hyphens are dropped; when
 * what is left is digits starting with 0, the 0 becomes +972 (`050-970 0` gives `+972509700`). Anything else gives
 * null. The result holds digits and one plus only.
 */
export function localPhonePrefix(term: string): string | null {
  const local = term.replace(/[ -]/g, '');
  return /^0[0-9]+$/.test(local) ? '+972' + local.slice(1) : null;
}
