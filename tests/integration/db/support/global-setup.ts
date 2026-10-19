import postgres from 'postgres';
import { DATABASE_URL } from './db.js';

export default async function setup(): Promise<void> {
  const sql = postgres(DATABASE_URL, { max: 1, connect_timeout: 5 });
  try {
    await sql`select 1`;
  } catch {
    throw new Error('Local database unreachable: run pnpm db:start (needs Docker Desktop)');
  } finally {
    await sql.end({ timeout: 1 });
  }
}
