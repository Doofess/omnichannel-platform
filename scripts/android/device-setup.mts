// Prepares the local stack for the Android test build on a phone (scripts/android-device.sh): the API login role's
// local-only password, then the Landmark organization, branch and a synthetic first manager through branch-setup
// (D368). Local database only; the phone and the operator id are synthetic, and no code is ever sent.
// The first local account to sign in with the manager phone keeps it, and branch-setup links every enabled account
// that holds it. --new-account disables those local accounts, takes the phone off them (phone sign-in refuses a
// disabled account that still holds the number, app.sign_in_lookup) and sets the manager row back to invited, so the
// next phone sign-in with the number makes a new account, which becomes the manager.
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

const args = process.argv.slice(2);
if (args.some((a) => a !== '--new-account')) {
  process.stdout.write('Usage: bash scripts/android-device.sh [--new-account]\n');
  process.exit(2);
}
const newAccount = args.includes('--new-account');

const sql = postgres(DB, { max: 1, connect_timeout: 5, onnotice: () => {} });
try {
  // The same local-only password the database tests set (tests/integration/db/support/global-setup.ts).
  await sql.unsafe(`ALTER ROLE app_api_authenticator PASSWORD 'local-only-app-api'`);

  // Before branch-setup, whose link step would otherwise link the old account again. Through the owner connection:
  // the phone of an account changes otherwise only by account recovery. Disabled accounts that still hold the phone
  // (from an earlier run) are freed too.
  if (newAccount) {
    const released = await sql.begin(async (tx) => {
      const gone = await tx<{ id: string }[]>`
        update app.app_accounts set access_state = 'disabled', verified_phone_e164 = null, phone_verified_at = null
         where verified_phone_e164 = ${MANAGER_PHONE}
        returning id`;
      await tx`update app.staff_members set account_id = null, state = 'invited'
                where organization_id = ${LANDMARK.orgId} and phone_e164 = ${MANAGER_PHONE}
                  and account_id is not null and state <> 'disabled'`;
      return gone.length;
    });
    process.stdout.write(
      released === 0
        ? 'No local account holds 050-970-0001.\n'
        : `Disabled ${released} local account(s) and freed 050-970-0001; the next phone sign-in with it makes a new account, the manager.\n`,
    );
  }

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

  const [linked] = await sql<{ account_id: string }[]>`
    select s.account_id
      from app.staff_members s
     where s.organization_id = ${LANDMARK.orgId} and s.phone_e164 = ${MANAGER_PHONE} and s.state <> 'disabled'
       and s.account_id is not null`;
  if (linked !== undefined) {
    process.stdout.write(
      '050-970-0001 already belongs to a local account: sign in with 050-970-0001 on the phone,\n' +
        'or start over with a new account: bash scripts/android-device.sh --new-account\n',
    );
  }
} finally {
  await sql.end({ timeout: 1 });
}
