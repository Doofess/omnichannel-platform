import { serve } from '@hono/node-server';

// Local runner only; Vercel uses index.ts directly.
// Files go to the local Supabase stack's Storage (STORAGE_MODE=supabase). The server-only key comes from the
// environment (STORAGE_SECRET_KEY, e.g. through `op run` or the stack's `supabase status -o env`); it is never printed.
// Desktop quick sign-in mints sessions with SUPABASE_SECRET_KEY, which VERIFY_MODE=dev also requires (same source, same rule).
process.env['STORAGE_MODE'] ??= 'supabase';
const { default: app } = await import('./index.js');
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`api listening on http://localhost:${info.port}`);
});
