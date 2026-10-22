import type { ErrorCode, Form } from '@omni/booking-domain';
import { en } from './catalog.en.js';
import { he, type HeEntry, type StringKey } from './catalog.he.js';
import { enErrors, heErrors } from './errors.js';

export { en, he };
export type { StringKey };

export type Lang = 'he' | 'en';
export type FormOfAddress = 'masculine' | 'feminine' | 'prefer_not_to_say';
export type StringContext = { lang: Lang; form: Form };

/** prefer_not_to_say, null and undefined all give the slash form (D152). */
export function formFor(f: FormOfAddress | null | undefined): Form {
  return f === 'masculine' || f === 'feminine' ? f : 'slash';
}

const LRI = '⁦';
const PDI = '⁩';
// Only values that are LTR text in any language. Dates and times are locale-formatted (a Hebrew month name inside
// an LTR isolate reads in the wrong order), so they stay out and flow with the surrounding text.
const ISOLATED_ARGS = new Set(['phone', 'email', 'code']);

function pick(entry: HeEntry, form: Form): string {
  return typeof entry === 'string' ? entry : entry[form];
}

function fill(template: string, args: Record<string, string | number> | undefined): string {
  return template.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const value = args?.[name];
    if (value === undefined) {
      // Development and tests fail loudly; a release build shows the placeholder rather than crashing a screen.
      if (typeof process === 'undefined' || process.env.NODE_ENV !== 'production') {
        throw new Error(`Missing string argument "${name}"`);
      }
      return `{${name}}`;
    }
    return ISOLATED_ARGS.has(name) ? `${LRI}${value}${PDI}` : String(value);
  });
}

export function t(key: StringKey, ctx: StringContext, args?: Record<string, string | number>): string {
  const template = ctx.lang === 'he' ? pick(he[key], ctx.form) : en[key];
  return fill(template, args);
}

export function errorMessage(code: ErrorCode, ctx: StringContext): string {
  return ctx.lang === 'he' ? pick(heErrors[code], ctx.form) : enErrors[code];
}
