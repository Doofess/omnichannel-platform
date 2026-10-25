// Generates assets/pdfjs/pdf.html: one self-contained page with the pdfjs-dist library inlined in a module
// script and the worker source started from a Blob URL. Nothing is fetched at run time (D233).
// Usage: pnpm --filter @omni/mobile build:pdfjs   (reads node_modules/pdfjs-dist; commit the result)
//
// This uses pdfjs-dist's `legacy/` build, not `build/`: the modern build calls Promise.try (Chrome 128),
// Map.prototype.getOrInsertComputed (Chrome 145) and Promise.withResolvers (Safari 17.4) unpolyfilled, which
// breaks on Android System WebView 120 and iOS 16. The legacy build bundles those polyfills.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('pdfjs-dist/package.json'));
const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const read = (...p) => readFileSync(join(pkgDir, ...p), 'utf8');

const lib = read('legacy', 'build', 'pdf.min.mjs').trimEnd();
const worker = read('legacy', 'build', 'pdf.worker.min.mjs');
const page = readFileSync(join(here, 'pdfjs-page.js'), 'utf8');

// The library ends with `export{a as b,c,...};`. An inline module cannot be imported, so expose it as a global.
const exportMatch = /export\s*\{([^}]*)\}\s*;?$/.exec(lib);
if (!exportMatch) throw new Error('pdf.min.mjs no longer ends with an export list');
const body = lib.slice(0, exportMatch.index);
if (/(^|[;\n])\s*(export|import)\b(?!\s*[.(])/.test(body)) throw new Error('unexpected import/export statement in pdf.min.mjs');
const entries = exportMatch[1]
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    const m = /^(\S+)\s+as\s+(\S+)$/.exec(s);
    return m ? `${m[2]}:${m[1]}` : s;
  });
const libScript = `${body}\nglobalThis.pdfjsLib={${entries.join(',')}};`;

// Keep `</script` and `<!--` from ending or confusing the inline script: write every `<` as an escape.
const BACKSLASH = String.fromCharCode(92); // written out so no escape sequence sits in this source
const escapeChar = (c) => BACKSLASH + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0');
const LINE_SEPARATORS = new RegExp('[' + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']', 'g');
const asString = (s) => JSON.stringify(s).replace(/</g, escapeChar).replace(LINE_SEPARATORS, escapeChar);
if (/<\/script/i.test(libScript + page) || /<!--/.test(libScript + page)) {
  throw new Error('the inline module scripts contain a sequence that would end the script element');
}

const html = `<!-- pdfjs-dist ${version} -->
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
<style>
html,body{margin:0;padding:0;background:#fff}
#pages{display:flex;flex-direction:column;align-items:center;gap:8px}
.page{background:#fff}
canvas{display:block}
</style>
</head>
<body>
<div id="pages"></div>
<script type="module">
${libScript}
</script>
<script type="module">
const PDFJS_WORKER_SOURCE = ${asString(worker)};
${page}
</script>
</body>
</html>
`;

writeFileSync(join(here, '..', 'assets', 'pdfjs', 'pdf.html'), html);
console.log(`pdf.html written for pdfjs-dist ${version} (${(html.length / 1024).toFixed(0)} KiB)`);
