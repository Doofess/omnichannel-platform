/** A phone number as a person reads it (D439): Israeli numbers in the national form `050-970-0001`, others as `+digits`. */
export function formatPhone(e164: string): string {
  const rest = e164.startsWith('+') ? e164.slice(1) : e164;
  if (!/^\d+$/.test(rest)) return e164;
  if (rest.startsWith('972')) {
    const national = `0${rest.slice(3)}`;
    if (national.length === 10) return `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`;
    if (national.length === 9) return `${national.slice(0, 2)}-${national.slice(2, 5)}-${national.slice(5)}`;
  }
  return `+${rest}`;
}
