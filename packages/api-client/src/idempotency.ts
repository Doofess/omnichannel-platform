/** 32 lowercase hex chars from crypto.getRandomValues. No Node imports: the app may inject its own generator. */
export function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { getRandomValues?: <T extends Uint8Array>(a: T) => T } }).crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('globalThis.crypto.getRandomValues is unavailable; pass a newIdempotencyKey option');
  }
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
