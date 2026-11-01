import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'assets', 'pdfjs', 'pdf.html'), 'utf8');
const pinned = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> })
  .devDependencies['pdfjs-dist'];

it('pdf.html declares the pinned pdfjs-dist version and has no external src/href', () => {
  expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
  expect(html.split(/\r?\n/)[0]).toBe(`<!-- pdfjs-dist ${pinned} -->`);
  // Markup only: no tag in the page may point anywhere with src or href.
  const tags = html.match(/<(script|link|img|iframe|source|a|base)\b[^>]*>/gi) ?? [];
  expect(tags.length).toBeGreaterThan(0);
  for (const tag of tags) expect(tag).not.toMatch(/\b(src|href)\s*=/i);
});

it('pdf.html carries a content security policy that allows no network access', () => {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
  expect(csp).toBeDefined();
  expect(csp).toContain("default-src 'none'");
  expect(csp).not.toMatch(/https?:|\*/);
});
