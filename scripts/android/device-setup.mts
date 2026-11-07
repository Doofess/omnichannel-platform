// Prepares the local stack for the Android test build on a phone (scripts/android-device.sh): the API login role's
// local-only password, then the Landmark organization, branch and a synthetic first manager through branch-setup
// (D368). Local database only; the phone and the operator id are synthetic, and no code is ever sent.
import postgres from 'postgres';
import { main } from '../../packages/branch-setup/src/cli.js';
import { LANDMARK } from '../../packages/branch-setup/src/spec.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
/**
 * Typed in the app as 050-970-0001; the local API (VERIFY_MODE=dev) accepts the code 123456 for it. No test uses it:
 * the fixed test phones (+972500000001 and the like) belong to test accounts that stay in the local database.
 */
const MANAGER_PHONE = '+972509700001';
const OPERATOR_ID = '00000000-0000-4000-8000-000000000001';

const sql = postgres(DB, { max: 1, connect_timeout: 5, onnotice: () => {} });
try {
  // The same local-only password the database tests set (tests/integration/db/support/global-setup.ts).
  await sql.unsafe(`ALTER ROLE app_api_authenticator PASSWORD 'local-only-app-api'`);

  const code = await main(
    ['apply', '--manager-name', 'מנהל בדיקה'],
    { SETUP_DATABASE_URL: DB, SETUP_MANAGER_PHONE: MANAGER_PHONE, SETUP_OPERATOR_ID: OPERATOR_ID },
    (line) => process.stdout.write(`${line}\n`),
  );
  if (code !== 0) process.exit(code);

  // branch-setup never adds a second manager, so a branch left with another one keeps the phone out.
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n
      from app.staff_role_grants g join app.staff_members s on s.id = g.staff_id
     where g.branch_id = ${LANDMARK.branchId} and g.role = 'manager' and g.revoked_at is null
       and s.phone_e164 = ${MANAGER_PHONE} and s.state <> 'disabled'`;
  if ((r?.n ?? 0) === 0) {
    process.stdout.write('The local Landmark branch has another manager, so 050-970-0001 would not get in as one.\n');
    process.exit(1);
  }
} finally {
  await sql.end({ timeout: 1 });
}
