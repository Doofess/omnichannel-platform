import { serve } from '@hono/node-server';
import { portInUse } from './port-in-use.js';

// Local runner only; Vercel uses index.ts directly.
// Files go to the local Supabase stack's Storage (STORAGE_MODE=supabase). The server-only key comes from the
// environment (STORAGE_SECRET_KEY, e.g. through `op run` or the stack's `supabase status -o env`); it is never printed.
// Desktop quick sign-in mints sessions with SUPABASE_SECRET_KEY, which VERIFY_MODE=dev also requires (same source, same rule).
const port = Number(process.env.PORT ?? 8787);
if (await portInUse(port)) {
  // Listening would still succeed on the other address, and the emulator would reach the other program.
  console.error(`Port ${port} is already in use on this PC (127.0.0.1 or ::1). Stop that program, or set PORT.`);
  process.exit(1);
}
process.env['STORAGE_MODE'] ??= 'supabase';
const { default: app } = await import('./index.js');
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`api listening on http://localhost:${info.port}`);
});
