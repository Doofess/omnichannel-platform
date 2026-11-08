import postgres from 'postgres';
import { DATABASE_URL } from './db.js';

export default async function setup(): Promise<void> {
  const sql = postgres(DATABASE_URL, { max: 1, connect_timeout: 5 });
  try {
    await sql`select 1`;
  } catch {
    throw new Error('Local database unreachable: run pnpm db:start (needs Docker Desktop)');
  }
  try {
    // Local-only passwords for the login roles (the migration sets none; real environments set theirs out-of-band).
    await sql.unsafe(`ALTER ROLE app_api_authenticator PASSWORD 'local-only-app-api'`);
    await sql.unsafe(`ALTER ROLE app_operator PASSWORD 'local-only-operator'`);
    await sql.unsafe(`ALTER ROLE app_worker_authenticator PASSWORD 'local-only-worker'`);
    // Each fixtures module takes a block of test phones from this sequence (a db reset drops it with the numbers it guarded).
    await sql.unsafe('CREATE SEQUENCE IF NOT EXISTS public.test_phone_block');
  } catch (e) {
    throw new Error(`Cannot set local role passwords: run pnpm db:reset to apply migrations (${String(e)})`);
  } finally {
    await sql.end({ timeout: 1 });
  }
}
