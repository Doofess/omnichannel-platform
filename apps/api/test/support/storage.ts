import { execSync } from 'node:child_process';

// Keys of the local Supabase stack for the Storage tests. Read from `supabase status -o env` into memory only: nothing
// here prints, logs or writes a key. A missing key is an error (the tests fail, they do not skip).

export type LocalStackKeys = { secretKey: string; anonKey: string; jwtSecret: string };

let cached: LocalStackKeys | undefined;

function parseEnvLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (m?.[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2];
  }
  return out;
}

/** The service key (SECRET_KEY, else SERVICE_ROLE_KEY), the anon key and the JWT secret of the running local stack. */
export function localStackKeys(): LocalStackKeys {
  if (cached !== undefined) return cached;
  let text: string;
  try {
    text = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
  } catch {
    throw new Error('Could not run `npx supabase status -o env`: is the local Supabase stack running?');
  }
  const v = parseEnvLines(text);
  const secretKey = v['SECRET_KEY'] || v['SERVICE_ROLE_KEY'];
  const anonKey = v['ANON_KEY'] || v['PUBLISHABLE_KEY'];
  const jwtSecret = v['JWT_SECRET'];
  if (!secretKey) throw new Error('No SECRET_KEY or SERVICE_ROLE_KEY in `supabase status -o env`');
  if (!anonKey) throw new Error('No ANON_KEY in `supabase status -o env`');
  if (!jwtSecret) throw new Error('No JWT_SECRET in `supabase status -o env`');
  cached = { secretKey, anonKey, jwtSecret };
  return cached;
}
