// Vercel build: bundles src/index.ts into dist/index.js. Workspace packages (@omni/booking-domain exports
// TypeScript source) are inlined; npm dependencies stay external so Vercel traces them, and the Hono preset
// finds its entry by the remaining `from "hono"` import.
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.entries(pkg.dependencies)
  .filter(([, version]) => !version.startsWith('workspace:'))
  .flatMap(([name]) => [name, `${name}/*`]);

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: 'dist/index.js',
  external,
  sourcemap: true,
  logLevel: 'info',
});
