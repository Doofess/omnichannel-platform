import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The public installer must not hold a real branch's contact details: the WhatsApp link comes from the API and the
// map opens on the city, so neither shipped source carries a built-in number.
const source = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

describe('no built-in branch contact details in the shipped app', () => {
  it('config.ts and MapPicker.tsx hold no wa.me number', () => {
    for (const file of ['../../src/main/config.ts', '../../src/renderer/branch/MapPicker.tsx']) {
      expect(source(file), file).not.toMatch(/wa\.me\/\d/i);
    }
  });

  it('config.ts has no WhatsApp setting at all', () => {
    expect(source('../../src/main/config.ts')).not.toMatch(/whatsapp/i);
  });
});
