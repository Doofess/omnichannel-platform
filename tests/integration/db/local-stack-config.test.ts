import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The local stack's config.toml, read as text: the CLI decides which containers `db:start` runs from it.
const config = readFileSync(new URL('../../../supabase/config.toml', import.meta.url), 'utf8');

/** The body of one top-level TOML table, from its `[name]` header to the next header. */
function table(name: string): string | undefined {
  const lines = config.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `[${name}]`);
  if (start < 0) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^\s*\[/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

describe('local Supabase stack config (#317)', () => {
  it('local_stack_starts_without_logflare_and_vector', () => {
    // On Windows, Vector restarts in a loop (it needs the unauthenticated Docker tcp port we keep off),
    // and Logflare only backs the Studio Logs pages: together about 700 MB of RAM for nothing (#317).
    const analytics = table('analytics');
    expect(analytics).toBeDefined();
    expect(analytics).toMatch(/^\s*enabled\s*=\s*false\s*(#.*)?$/m);
    expect(analytics).not.toMatch(/^\s*enabled\s*=\s*true\b/m);
  });
});
