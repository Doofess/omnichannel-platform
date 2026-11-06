export interface VersionHeaderOptions {
  /** Only requests whose URL starts with this get the header (the Supabase hosts must not). */
  apiUrl: string;
  version: string;
  /** Called for a 426 from the API; the response is still returned and its body untouched. */
  onUpdateRequired: () => void;
}

/** Wraps a fetch so every call to our API names the app version, and a 426 answer is reported (D364). */
export function withDesktopVersion(fetchImpl: typeof fetch, opts: VersionHeaderOptions): typeof fetch {
  const prefix = opts.apiUrl.replace(/\/+$/, '');
  const urlOf = (input: Parameters<typeof fetch>[0]): string =>
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const isApiUrl = (url: string): boolean => url.startsWith(prefix) && (url.length === prefix.length || '/?#'.includes(url[prefix.length]!));
  return async (input, init) => {
    const url = urlOf(input);
    if (!isApiUrl(url)) return fetchImpl(input, init);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    headers.set('x-desktop-version', opts.version);
    const res = await fetchImpl(input, { ...init, headers });
    if (res.status === 426) opts.onUpdateRequired();
    return res;
  };
}
