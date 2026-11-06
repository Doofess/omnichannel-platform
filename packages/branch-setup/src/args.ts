export type Args = { command: 'plan' | 'apply'; confirm?: string; managerName: string };

export const USAGE = 'Usage: pnpm branch-setup plan|apply --manager-name "<name>" [--confirm <first 8 of the branch id>]';

export function parseArgs(argv: string[]): Args | { error: string } {
  const [command, ...rest] = argv;
  if (command !== 'plan' && command !== 'apply') return { error: USAGE };
  let managerName: string | undefined;
  let confirm: string | undefined;
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined) return { error: USAGE };
    if (flag === '--manager-name') managerName = value;
    else if (flag === '--confirm') confirm = value;
    else return { error: USAGE };
  }
  if (managerName === undefined || managerName.trim() === '') return { error: USAGE };
  return confirm === undefined ? { command, managerName } : { command, managerName, confirm };
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A database other than the local stack needs the first 8 characters of the branch id (the importer's rule). */
export function checkTarget(url: string, branchId: string, confirm: string | undefined): 'ok' | 'CONFIRM_REQUIRED' {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return 'CONFIRM_REQUIRED';
  }
  if (LOCAL_HOSTS.has(host)) return 'ok';
  return confirm === branchId.slice(0, 8) ? 'ok' : 'CONFIRM_REQUIRED';
}
