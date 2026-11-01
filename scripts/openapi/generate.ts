import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildOpenApi } from '../../packages/api-contract/src/openapi/build.js';
import { ROUTES } from '../../packages/api-contract/src/openapi/manifest.js';

// Writes packages/api-contract/openapi.json from the route manifest. Run through `pnpm openapi:generate`.
// An optional first argument names another output file (the check script uses it).
const out = process.argv[2] ?? fileURLToPath(new URL('../../packages/api-contract/openapi.json', import.meta.url));
writeFileSync(out, `${JSON.stringify(buildOpenApi(ROUTES), null, 2)}\n`);
