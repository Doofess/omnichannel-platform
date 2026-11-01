/** Day and month in words plus the time, in branch time (Asia/Jerusalem): "26 באוקטובר, 16:00". The time is an LTR isolate. */
export function formatWhen(iso: string, lang: 'he' | 'en'): string {
  try {
    const d = new Date(iso);
    const zone = { timeZone: 'Asia/Jerusalem' } as const;
    const day = new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', { ...zone, day: 'numeric', month: 'long' }).format(d);
    const time = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    return `${day}, ⁦${time}⁩`;
  } catch {
    return iso;
  }
}
