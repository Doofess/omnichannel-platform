---
name: staging-deploy
description: Push merged migrations to the gymbro-staging Supabase project and deploy the API from main to gymbro-api-staging on Vercel, then smoke-test it. Run only when the user types /staging-deploy.
disable-model-invocation: true
---

# Deploy main to staging

Staging is Supabase project `gymbro-staging` (ref `gjfthqplmcusedzpkcka`) and Vercel project `gymbro-api-staging`, at `https://gymbro-api-staging.vercel.app`. See `docs/INFRASTRUCTURE.md`. Run every step from the root of a clone of this repository, on an up-to-date `main`. Stop and report at the first unexpected result. Never deploy a feature branch to production.

1. **Check the checkout.** `git switch main && git pull --ff-only`, then `git status --short` must print nothing. Note `git rev-parse --short HEAD`.

2. **Link both projects.** The commands below act on whatever project the clone is linked to, so link it to staging every time, whatever an earlier link said. Shell state does not persist between Bash calls, so each `op run` command below is one self-contained Bash call: it loads the 1Password service account (D199), writes a scratch env file outside the repo that holds only an `op://` reference, runs `op run`, and deletes the file on exit. Never print secret values.

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('OP_SERVICE_ACCOUNT_TOKEN','User')" | tr -d '\r\n')"
   ENV_FILE="$(cygpath -w "$(mktemp)")"
   trap 'rm -f "$ENV_FILE"' EXIT
   printf '%s\n' 'SUPABASE_DB_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner' > "$ENV_FILE"
   op run --env-file="$ENV_FILE" -- npx supabase link --project-ref gjfthqplmcusedzpkcka
   ```

   Then, after noting whether the root holds a `.env.local`, `apps/api/node_modules/.bin/vercel link --yes --project gymbro-api-staging`. Stop if it says it created a project: `--yes` makes one when the name matches none. Both links live in gitignored files (`supabase/.temp/`, `.vercel/`). Linking can pull the project's development variables into the root `.env.local`: if the link created that file, delete it without opening it; if one was there before, the link merges into it, so stop and tell the user.

3. **Dry run.** The same self-contained call, pushing with `--dry-run`.

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('OP_SERVICE_ACCOUNT_TOKEN','User')" | tr -d '\r\n')"
   ENV_FILE="$(cygpath -w "$(mktemp)")"
   trap 'rm -f "$ENV_FILE"' EXIT
   printf '%s\n' 'SUPABASE_DB_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner' > "$ENV_FILE"
   op run --env-file="$ENV_FILE" -- npx supabase db push --linked --dry-run
   ```

   The output must list only migrations that are on `main` and newer than the last one in `docs/INFRASTRUCTURE.md`. Stop if it lists anything else, reports drift, or asks to repair history. Show the list to the user.

4. **Push.** Run the same self-contained call with `--yes` in place of `--dry-run`. `op run` masks the password in the output.

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('OP_SERVICE_ACCOUNT_TOKEN','User')" | tr -d '\r\n')"
   ENV_FILE="$(cygpath -w "$(mktemp)")"
   trap 'rm -f "$ENV_FILE"' EXIT
   printf '%s\n' 'SUPABASE_DB_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner' > "$ENV_FILE"
   op run --env-file="$ENV_FILE" -- npx supabase db push --linked --yes
   ```

5. **Check the history.** Another self-contained call, then confirm that local and remote match.

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('OP_SERVICE_ACCOUNT_TOKEN','User')" | tr -d '\r\n')"
   ENV_FILE="$(cygpath -w "$(mktemp)")"
   trap 'rm -f "$ENV_FILE"' EXIT
   printf '%s\n' 'SUPABASE_DB_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner' > "$ENV_FILE"
   op run --env-file="$ENV_FILE" -- npx supabase migration list --linked
   ```

6. **Deploy the API.** From the repo root, run `apps/api/node_modules/.bin/vercel deploy --prod --yes`. Note the deployment URL it prints.

7. **Smoke-test.**

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://gymbro-api-staging.vercel.app/api/v1/auth/configuration   # 200
   curl -s -i https://gymbro-api-staging.vercel.app/api/v1/me | head -1                                          # 401
   ```

   `/me` must answer `401` with `application/problem+json` and code `UNAUTHENTICATED`.

8. **Record it.**
   - Update the staging row in `docs/INFRASTRUCTURE.md` with the last migration, the API commit and today's date.
   - Ship it on a docs branch with a PR, because `main` is protected.

Staging keeps `VERIFY_MODE=disabled` until the user approves a live WhatsApp send. This skill never changes Vercel environment variables, and it never sends a message.
