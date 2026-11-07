import { describe, expect, it } from 'vitest';
import { checkTarget, parseArgs } from '../src/args.js';

const BRANCH = '58f26f81-aa11-4fc0-86d5-c71b0c313e2c';
const LOCAL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const POOLER = 'postgresql://postgres.gjfthqplmcusedzpkcka@aws-1-eu-central-1.pooler.supabase.com:5432/postgres';

describe('parseArgs', () => {
  it('reads the command and manager name', () => {
    expect(parseArgs(['plan', '--manager-name', 'X'])).toEqual({ command: 'plan', managerName: 'X' });
  });

  it('reads apply with a confirm code', () => {
    expect(parseArgs(['apply', '--manager-name', 'X', '--confirm', '58f26f81'])).toEqual({
      command: 'apply',
      managerName: 'X',
      confirm: '58f26f81',
    });
  });

  it('needs a manager name', () => {
    expect(parseArgs(['plan'])).toHaveProperty('error');
  });

  it('refuses an unknown command', () => {
    expect(parseArgs(['delete', '--manager-name', 'X'])).toHaveProperty('error');
  });
});

describe('checkTarget', () => {
  it('lets a local database through without a confirm code', () => {
    expect(checkTarget(LOCAL, BRANCH, undefined)).toBe('ok');
  });

  it.each([undefined, 'deadbeef'])('needs the right confirm code elsewhere (%j)', (confirm) => {
    expect(checkTarget(POOLER, BRANCH, confirm)).toBe('CONFIRM_REQUIRED');
  });

  it('accepts the first 8 characters of the branch id', () => {
    expect(checkTarget(POOLER, BRANCH, '58f26f81')).toBe('ok');
  });
});
