import { describe, expect, it } from 'vitest';
import { owner } from './support/db.js';

/** SMS-era and step-up names must not survive anywhere in the app/public catalog (D200-D202). */
const OLD = /sms|step_up|staff_assurance/i;

async function names(query: Promise<readonly Record<string, unknown>[]>): Promise<string[]> {
  return (await query).map((r) => String(r['n'])).filter((n) => OLD.test(n));
}

describe('catalog naming guard', () => {
  it('relations, constraints, triggers, policies and functions carry no old names', async () => {
    const hits = [
      ...(await names(owner`select c.relname as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('app','public')`)),
      ...(await names(owner`select o.conname as n from pg_constraint o join pg_namespace s on s.oid = o.connamespace where s.nspname in ('app','public')`)),
      ...(await names(owner`select t.tgname as n from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace s on s.oid = c.relnamespace where not t.tgisinternal and s.nspname in ('app','public')`)),
      ...(await names(owner`select p.polname as n from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('app','public')`)),
      ...(await names(owner`select p.proname as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('app','public')`)),
      ...(await names(owner`select column_name as n from information_schema.columns where table_schema in ('app','public')`)),
    ];
    expect(hits).toEqual([]);
  });

  it('function bodies and constraint definitions carry no old names', async () => {
    const bodies = (
      await owner`select p.oid::regprocedure::text as n, p.prosrc as src from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('app','public')`
    )
      .filter((r) => OLD.test(String(r['src'])))
      .map((r) => String(r['n']));
    expect(bodies).toEqual([]);
    const defs = (
      await owner`select o.conname || ': ' || pg_get_constraintdef(o.oid) as n from pg_constraint o join pg_namespace s on s.oid = o.connamespace where s.nspname in ('app','public')`
    )
      .map((r) => String(r['n']))
      .filter((n) => OLD.test(n));
    expect(defs).toEqual([]);
  });
});
