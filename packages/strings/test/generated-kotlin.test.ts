import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { en, he } from '../src/index.js';
import { heErrors } from '../src/errors.js';
import { renderKotlin, matchesCommitted } from '../scripts/generate-kotlin.js';

it('the committed Generated.kt is current', () => {
  const committed = readFileSync(new URL('../../../apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt', import.meta.url), 'utf8');
  expect(matchesCommitted(committed)).toBe(true);
});

it('the drift check ignores CRLF checkouts (core.autocrlf) but still catches real drift', () => {
  const next = renderKotlin();
  expect(matchesCommitted(next.replace(/\n/g, '\r\n'))).toBe(true);
  expect(matchesCommitted(next + '// drift\n')).toBe(false);
});

it('every key has a constant and every gendered entry has three forms', () => {
  const out = renderKotlin();
  for (const key of Object.keys(en)) expect(out).toContain(`"${key}"`);
  expect((out.match(/HeEntry\.Forms\(/g) ?? []).length).toBe(
    Object.values(he).filter((v) => typeof v !== 'string').length + Object.values(heErrors).filter((v) => typeof v !== 'string').length,
  );
});

it('escapes Kotlin string specials', () => {
  expect(renderKotlin()).not.toMatch(/[^\\]"\$\{/); // no raw ${ inside a Kotlin string
});
