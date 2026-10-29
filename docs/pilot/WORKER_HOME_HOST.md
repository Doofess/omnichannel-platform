# Running the worker on the home Linux machine

Prefer a guided run? `bash scripts/worker-home-host-wizard.sh`

Decision D184 (`docs/DECISIONS.md`): for the pilot the worker runs as an always-on service on your own Linux machine at home. It only makes outbound connections. This is the setup guide for launch item O16 in `docs/pilot/LAUNCH_READINESS.md`.

Commands below are meant to be copied one block at a time. Lines starting with `sudo` need an administrator account. Anything in CAPITALS (like `PROJECT_REF`) is a placeholder you replace.

## 1. What the worker does, and why it must stay on

The worker is one program (`apps/api/src/worker/main.ts`) that wakes up every 15 seconds and runs one "pass". Each pass does, in order:

1. **Periods:** creates upcoming availability periods ahead of time (including the Wednesday lock reminder jobs), and publishes every period whose Friday 12:00 lock has passed.
2. **Standing:** books the due occurrences of standing appointment series (D189), or records a skip and notifies the trainer.
3. **Standing hours:** queues a one-time trainer notice for a standing booking that falls outside branch hours (D190).
4. **Reminders:** turns due appointment reminders into notification events.
5. **Outbox:** turns events into inbox messages and push attempts.
6. **Push:** sends the push notifications through Expo.
7. **Receipts:** asks Expo whether the pushes arrived and marks dead device tokens invalid.

If the machine or the worker is down:

- Publication catches up. Everything is stored in the database, so when the worker comes back the first pass publishes the periods whose Friday 12:00 has already passed.
- In the meantime members cannot book into those periods (they are not published yet), and Wednesday lock reminders and other notifications are late.
- A reminder is dropped, not sent, if the worker only reaches it after the appointment has started (`apps/api/src/worker/reminders.ts` marks the job `dropped` / `late_at_start` when `now >= appointment start`, rule in `packages/booking-domain/src/notify.ts`). A reminder that is late but still before the start is sent late.
- Failed sends are retried with backoff and then given up: outbox events 6 tries over about 7 hours, push sends 4 tries over about 20 minutes.
- Reminders for appointments that were cancelled or changed meanwhile are not sent (marked obsolete).

Clock: the worker asks the database for the time (`dbWorkerClock`, `clock_timestamp()`), so scheduling does not depend on your machine's clock. Still keep the clock synced (section 2), because log timestamps and TLS certificate checks use it.

## 2. Requirements

- A Linux machine that is on 24/7. The worker uses very little CPU and memory.
- Outbound internet only. **No open ports, no port forwarding, no router changes.** The worker calls out to your Supabase database and to `exp.host` (Expo push). Nothing calls in.
- Node.js **26** (`.nvmrc` is `26`; root `package.json` says `"node": ">=26"`).
- pnpm **12.4.1** (root `package.json`, `"packageManager": "pnpm@12.4.1"`), provided by Corepack.
- `git`, `curl`, `openssl`, and a systemd-based distribution (Ubuntu, Debian, Fedora and Raspberry Pi OS all are). Commands use Debian/Ubuntu names; adjust for others.
- Set the BIOS option "restore on AC power loss" to "power on", so the machine comes back after a power cut.

Check the machine's clock is synced:

```bash
timedatectl
```

You want `System clock synchronized: yes`. If it says `no`:

```bash
sudo timedatectl set-ntp true
```

### Install Node 26

```bash
node -v
```

If it is not `v26.x`, install the official Linux build from https://nodejs.org/en/download (Linux, your CPU type, v26). Example for a 64-bit PC (replace `v26.X.Y` with the exact version on that page; use `linux-arm64` for a Raspberry Pi):

```bash
cd /tmp
curl -fsSLO https://nodejs.org/dist/v26.X.Y/node-v26.X.Y-linux-x64.tar.xz
sudo tar -xJf node-v26.X.Y-linux-x64.tar.xz -C /usr/local --strip-components=1
node -v
```

This puts `node` in `/usr/local/bin`, where every user and the service can find it.

### Install pnpm through Corepack

Corepack downloads the exact pnpm version the repo asks for. Recent Node releases may no longer ship it (I could not confirm for 26). Check:

```bash
corepack --version
```

If that says "command not found", install it first:

```bash
sudo npm install -g corepack
```

Then, in both cases:

```bash
sudo corepack enable
command -v pnpm
```

`command -v pnpm` prints where pnpm lives, normally `/usr/local/bin/pnpm`. Remember that path: the service file uses it (section 5).

## 3. One-time setup

### 3.1 A dedicated user

The worker must not run as you and never as root. Create a locked-down system user with its own small home folder:

```bash
sudo useradd --system --create-home --home-dir /var/lib/omni-worker --shell /usr/sbin/nologin omni-worker
sudo mkdir -p /opt/omni-worker
sudo chown omni-worker:omni-worker /opt/omni-worker
```

(`nologin` means nobody can log in as this user; you act as it with `sudo -u omni-worker`.)

### 3.2 Get the code

The machine only needs to read the repository. Create a fine-grained personal access token on GitHub limited to this one repository with **Contents: Read-only** (GitHub, Settings, Developer settings, Personal access tokens, Fine-grained tokens), then:

```bash
sudo -u omni-worker git clone https://x-access-token:YOUR_READ_ONLY_TOKEN@github.com/Doofess/omnichannel-platform.git /opt/omni-worker/app
```

The token is saved in `/opt/omni-worker/app/.git/config`, readable only by `omni-worker` and root. It is read-only and single-repository, and you can revoke it any time. If the repository is public, skip the token and use the plain URL `https://github.com/Doofess/omnichannel-platform.git`. If the repository's name differs, use the URL from the repo's green "Code" button.

Confirm it is on `main`:

```bash
sudo -u omni-worker git -C /opt/omni-worker/app status -sb
```

### 3.3 Install dependencies

```bash
cd /opt/omni-worker/app
sudo -u omni-worker pnpm install --frozen-lockfile
```

`--frozen-lockfile` installs exactly what the lockfile says and fails instead of changing it. The first run lets Corepack download pnpm 12.4.1 (answer `Y` if it asks). Development packages are installed on purpose: the worker is started with `tsx`, a dev dependency.

### 3.4 The environment file

The worker reads its settings from environment variables. They live in one file only root can read, because it contains the database password and the push token key.

```bash
sudo mkdir -p /etc/omni-worker
sudo cp /opt/omni-worker/app/deploy/worker/worker.env.example /etc/omni-worker/worker.env
sudo chown root:root /etc/omni-worker/worker.env
sudo chmod 600 /etc/omni-worker/worker.env
sudo nano /etc/omni-worker/worker.env
```

Replace every placeholder. The variables, all checked against the code:

| Variable | Required | What it is | Format | Read in |
| --- | --- | --- | --- | --- |
| `WORKER_DATABASE_URL` | yes | Postgres login of the worker (`app_worker_authenticator`) | Postgres URL, see below | `apps/api/src/worker/db.ts` |
| `PUSH_TOKEN_KEY` | yes | Key that decrypts the stored device push tokens | base64 of exactly 32 bytes (44 characters ending in `=`) | `apps/api/src/worker/main.ts` (`parsePushTokenKey`) |
| `EXPO_ACCESS_TOKEN` | no | Expo access token for sending pushes | any string; empty means none | `apps/api/src/worker/main.ts` |
| `FCM_PROJECT_ID` | no | Firebase project id for Android (FCM) pushes | the Firebase project id; set together with `FCM_SERVICE_ACCOUNT_JSON_B64`, both empty means Android pushes are not sent and their attempts fail with `transport_unconfigured` | `apps/api/src/notify/fcm.ts` (`parseFcmEnv`) |
| `FCM_SERVICE_ACCOUNT_JSON_B64` | no | Service account that signs FCM requests | base64 of the service-account JSON (from 1Password); set together with `FCM_PROJECT_ID` | `apps/api/src/notify/fcm.ts` (`parseFcmEnv`) |

Nothing else is read by the worker or the code it imports, and no `.env` file is loaded (only the real environment, which systemd fills from this file).

**`PUSH_TOKEN_KEY` must be exactly the value the API uses.** The API encrypts device push tokens with it when the apps register (`apps/api/src/env.ts`, `apps/api/src/routes/devices.ts`); the worker decrypts them to send pushes. With a different key every send fails. Copy the value from wherever the API's environment is configured. If the key was never created yet, make it once and put the same value in both places:

```bash
openssl rand -base64 32
```

Never replace the key later without a plan: tokens already stored cannot be decrypted with a new key.

**Which database connection string to use.** Use the Supavisor **session-mode pooler**:

```
postgresql://app_worker_authenticator.PROJECT_REF:URL_ENCODED_PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres?sslmode=require
```

That is: host `aws-0-REGION.pooler.supabase.com` (copy the exact host from the Supabase dashboard, "Connect" panel, "Session pooler"), port **5432**, username **`app_worker_authenticator.PROJECT_REF`** (role name, a dot, the project reference). The dashboard shows `postgres.PROJECT_REF`; keep that shape but replace the part before the dot with the role name.

Why: per the Supabase docs, the direct connection (`db.PROJECT_REF.supabase.co`) is IPv6-only unless the project has the paid IPv4 add-on, and many home internet lines have no working IPv6. The shared pooler (Supavisor) is IPv4. Session mode (5432) behaves like a normal Postgres connection. Transaction mode (6543) would also work with this code (it avoids prepared statements, `prepare: false` in `apps/api/src/db/client.ts`, and sets `app_worker` per transaction), but there is no reason to prefer it for a single worker. If your home line does have IPv6, the direct connection is also fine, and then the username is just `app_worker_authenticator`.

Not confirmed (the docs only show the `postgres.PROJECT_REF` form); check these during the smoke test:

- That the pooler accepts the custom role in the `role.PROJECT_REF` form.
- That the role-level `transaction_timeout = '60s'` from migration `20261019003400` (which O16 depends on) is applied to sessions opened through the pooler. Section 4 shows how to check.
- `sslmode=require` encrypts the connection but does not verify the server certificate. Full verification needs the Supabase CA certificate from the dashboard and extra options; not needed for the pilot.

Special characters in the password must be URL-encoded: `@` is `%40`, `/` is `%2F`, `:` is `%3A`, `#` is `%23`, `?` is `%3F`, `%` is `%25`. Simplest is a long random password made only of letters and digits.

Check the file is protected:

```bash
sudo ls -l /etc/omni-worker/worker.env
```

It must start with `-rw-------` and show `root root`.

## 4. Smoke test

Run one pass by hand with the same environment file the service will use:

```bash
cd /opt/omni-worker/app
sudo bash -c 'set -a; . /etc/omni-worker/worker.env; set +a; exec sudo -E -u omni-worker pnpm worker --once'
```

Expected, within a few seconds, and then the command exits by itself:

```
worker started
worker periods: materialized 0 periods 0 jobs, published 0 failed 0
worker stopped
```

The numbers can be higher. A `notes CONFIGURATION_INCOMPLETE` entry no longer appears for a missing consultant anchor (retired by D183); treat any other note as worth reading.

| Output | Meaning |
| --- | --- |
| `worker failed: <CODE>` before `worker started` | Could not start or connect: wrong URL or password, or the network/IPv6 problem above. Re-check `WORKER_DATABASE_URL`. |
| `worker failed: STEP_ERROR` right away, mentioning `WORKER_DATABASE_URL` or `PUSH_TOKEN_KEY` | A required variable is missing or malformed (empty, extra spaces or quotes, not 32 bytes of base64). |
| `worker failed: BAD_ARGUMENT` | A typo in the command line; only `--once` is accepted. |
| `worker step failed: <step> <CODE>` | The worker ran but one step failed; the loop continues. See section 6. |

To check the 60 s transaction cap, ask the database from the Supabase SQL editor: `select rolconfig from pg_roles where rolname = 'app_worker_authenticator';` should list `transaction_timeout=60s`. To check it also holds through the pooler, run `show transaction_timeout;` once over this exact connection string (for example with `psql` from any machine, using the same URL) and record the result as O16 evidence.

## 5. Install the service

The service file is `deploy/worker/omni-worker.service`. It runs the worker as `omni-worker`, reads `/etc/omni-worker/worker.env`, restarts the worker 10 seconds after any exit, and is locked down (no privilege gain, read-only system files).

It assumes pnpm is at `/usr/local/bin/pnpm`. If `command -v pnpm` printed something else, edit the `ExecStart=` line after copying, for example `ExecStart=/usr/bin/pnpm worker`. Alternatively `ExecStart=/usr/local/bin/corepack pnpm worker` (path from `command -v corepack`) does the same through Corepack.

The unit also assumes the clone is `/opt/omni-worker/app` and the user's home is `/var/lib/omni-worker`, exactly as created above. It sets `ProtectHome=true`, which hides `/home` from the service; that is fine because nothing lives there. If you cloned under `/home/...` instead, set `ProtectHome=read-only` (or move the clone). `ProtectSystem=strict` makes the whole system read-only for the service except `ReadWritePaths` (`/var/lib/omni-worker` for the pnpm/Corepack cache and `/opt/omni-worker` for the clone).

Install, start, and make it start at every boot:

```bash
sudo cp /opt/omni-worker/app/deploy/worker/omni-worker.service /etc/systemd/system/omni-worker.service
sudo systemctl daemon-reload
sudo systemctl enable --now omni-worker
```

`After=network-online.target` only truly waits for the network if your distribution's "wait online" service is active (usually automatic). If the worker fails once at boot and starts 10 seconds later by itself, the restart is doing its job.

I could not run systemd on the machine this guide was written on, so the first start is also the first test of the unit. If `systemctl status` shows `failed`, read `journalctl -u omni-worker -n 50 --no-pager`.

## 6. Check that it is running

```bash
systemctl status omni-worker
```

Look for `active (running)`. Live logs (Ctrl+C to leave):

```bash
journalctl -u omni-worker -f
```

The last hour:

```bash
journalctl -u omni-worker --since "1 hour ago"
```

Normal output is one `worker periods:` line every 15 seconds:

```
worker started
worker periods: materialized 0 periods 0 jobs, published 0 failed 0
worker periods: materialized 0 periods 0 jobs, published 0 failed 0
```

Lines that need attention:

- `worker step failed: <step> <CODE>`: `<step>` is one of `periods`, `reminders`, `outbox`, `push`, `receipts`; `<CODE>` is a short error code. The worker keeps going and retries on the next pass. A single line during a network blip is normal; the same line every 15 seconds is not. The line holds no secrets by design (only the step and code), so it is safe to share.
- `notes CONFIGURATION_INCOMPLETE` on a periods line: no longer expected (the anchor, O17, is retired by D183); read the note.
- `worker failed: ...`: the worker could not start; systemd retries every 10 seconds. Fix the cause (usually the env file), then `sudo systemctl restart omni-worker`.

## 7. Updating

Update after every merge to `main` that touches `apps/api/src/worker`, other code the worker imports (`apps/api/src/notify`, `apps/api/src/booking`, `packages/booking-domain`), `package.json` or the lockfile, or the database migrations (migrations are applied to Supabase separately, and the worker code must match the schema it runs against). If in doubt, update; it is harmless.

```bash
cd /opt/omni-worker/app
sudo -u omni-worker git pull --ff-only
sudo -u omni-worker pnpm install --frozen-lockfile
sudo systemctl restart omni-worker
journalctl -u omni-worker -n 20 --no-pager
```

`restart` stops cleanly (section 8) and starts again; the log should show `worker started` and a `worker periods:` line. If `deploy/worker/omni-worker.service` changed, copy it again and run `sudo systemctl daemon-reload` before the restart. If the variables in `deploy/worker/worker.env.example` changed, edit `/etc/omni-worker/worker.env` first.

## 8. Stopping, and when the machine was off

Clean stop (for example before a planned shutdown):

```bash
sudo systemctl stop omni-worker
```

systemd sends SIGTERM; the worker finishes the pass it is in (about a minute at most, because every transaction is capped at 60 s), closes the database connection, logs `worker stopped` and exits. If it takes more than 90 seconds, systemd force-kills it; job leases expire by themselves and a later pass picks the work up again, so this is safe. Ctrl+C in the smoke test does the same.

To stop it starting at boot: `sudo systemctl disable omni-worker`.

**If the machine was off, or the worker stopped, for a while:** do nothing. When it is back on, the service starts by itself and the first pass catches up. What is lost: notifications and Wednesday reminders due during the outage arrive late; reminders for appointments that already started are dropped; sends that used up their retries are given up; and members could not book into any period that was waiting for its Friday 12:00 publication. Check the logs after a long outage for repeated `worker step failed` lines.

If you know it will be off over a Friday noon (travel, power work), say so beforehand; there is no second worker to take over.

## 9. Security notes

- `/etc/omni-worker/worker.env` holds the database password and the push token key. Keep it `root:root`, mode `600`; never commit it or paste it into chat or tickets.
- Never run the worker as root, and do not give the `omni-worker` user `sudo`. The unit also hides most of the system from it.
- Keep the machine patched: `sudo apt update && sudo apt upgrade` every couple of weeks, and turn on automatic security updates (`sudo apt install unattended-upgrades`). Reboot after kernel updates; the service comes back by itself.
- No inbound ports are needed; do not forward any on the router. If you enable SSH to manage the machine, use keys only and do not expose it to the internet.
- The worker login `app_worker_authenticator` is narrow by design (only the tables and columns the worker needs, no deletes), so a leaked password is limited, but treat it as a secret.
- **Rotating the worker DB password:** set a new one on the database, as the project owner (Supabase SQL editor or `psql`): `ALTER ROLE app_worker_authenticator PASSWORD 'NEW_LONG_RANDOM_PASSWORD';`. Then edit `WORKER_DATABASE_URL` in `/etc/omni-worker/worker.env` (URL-encode special characters) and run `sudo systemctl restart omni-worker`; check the log shows `worker started`. Between the two steps the worker cannot log in and retries every 10 seconds, so do them back to back. Never put the password in a migration file or commit it.
- `PUSH_TOKEN_KEY` is not routine to rotate: stored device tokens are encrypted with it, so changing it needs a plan to re-register devices.
- Revoke the GitHub read-only token if the machine is lost or retired.

## 10. Evidence for launch item O16

For `docs/pilot/LAUNCH_READINESS.md` O16: `systemctl status omni-worker` showing active and enabled; a restart test (`sudo systemctl restart omni-worker`, log shows `worker stopped` then `worker started`); the effective `transaction_timeout` of the worker login through the pooler; and the synthetic outbox, reminder, push, receipt and `periods` checks.
