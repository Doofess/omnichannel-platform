/** Day, month and time in branch time (Asia/Jerusalem). Show it inside `<Ltr>`. */
export function formatWhen(iso: string, lang: 'he' | 'en'): string {
  try {
    return new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', {
      timeZone: 'Asia/Jerusalem',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
