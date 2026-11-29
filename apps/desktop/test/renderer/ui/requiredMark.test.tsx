// @vitest-environment jsdom
import type { NamePartsInput } from '@omni/client-core';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { NameFields } from '../../../src/renderer/ui/NameFields';
import { TextArea } from '../../../src/renderer/ui/TextArea';
import { TextField } from '../../../src/renderer/ui/TextField';
import { cleanup, expectNotStarred, expectStarred, installBridge, render, stubMatchMedia, typeInto } from '../helpers';

beforeEach(() => {
  installBridge();
  stubMatchMedia(() => false);
});
afterEach(cleanup);

const HE = { language: 'he', form_of_address: null } as const;
const inHe = (ui: React.ReactNode) => render(<Providers me={HE}>{ui}</Providers>);
const byId = (host: HTMLElement, id: string) => host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;

const NONE = { firstHe: '', lastHe: '', firstEn: '', lastEn: '' };
function Names({ rule }: { rule: 'oneOf' | 'both' }) {
  const [value, setValue] = useState<NamePartsInput>(NONE);
  return <NameFields testIdPrefix="n" value={value} onChange={(k, v) => setValue((cur) => ({ ...cur, [k]: v }))} shown={null} rule={rule} />;
}
const PARTS = ['first-he', 'last-he', 'first-en', 'last-en'];

describe('the required mark', () => {
  it('a_required_text_field_has_one_hidden_star_and_no_html_required', () => {
    const host = inHe(<TextField label="Name" required data-testid="f" />);
    const input = byId(host, 'f');
    expectStarred(input);
    const label = host.querySelector('label')!;
    expect(label.querySelectorAll('.field-required')).toHaveLength(1);
    expect(label.querySelector('.field-required')!.textContent).toBe('*');
    expect(label.querySelector('.field-required')!.getAttribute('aria-hidden')).toBe('true');
    expect(label.textContent).toContain('שדה חובה');
    expect(input.hasAttribute('required')).toBe(false);
  });

  it('a_plain_disabled_or_read_only_field_has_no_star', () => {
    const host = inHe(
      <>
        <TextField label="A" data-testid="a" />
        <TextField label="B" required disabled data-testid="b" />
        <TextField label="C" required readOnly data-testid="c" />
      </>,
    );
    for (const id of ['a', 'b', 'c']) expectNotStarred(byId(host, id));
  });

  it('a_required_text_area_has_the_star_and_keeps_its_attributes', () => {
    const host = inHe(
      <>
        <TextArea label="Why" required value="" onChange={() => {}} data-testid="t" />
        <TextArea label="Note" value="" onChange={() => {}} data-testid="u" />
        <TextArea label="Off" required disabled value="" onChange={() => {}} data-testid="v" />
      </>,
    );
    const t = host.querySelector<HTMLTextAreaElement>('[data-testid="t"]')!;
    expectStarred(t);
    expect(t.required).toBe(true);
    expect(t.getAttribute('aria-required')).toBe('true');
    expectNotStarred(host.querySelector<HTMLElement>('[data-testid="u"]'));
    expectNotStarred(host.querySelector<HTMLElement>('[data-testid="v"]'));
  });

  it('one_of_two_languages_lose_the_stars_on_the_other_language_while_one_has_text', async () => {
    const host = inHe(<Names rule="oneOf" />);
    for (const p of PARTS) expectStarred(byId(host, `n-${p}`));
    await typeInto(byId(host, 'n-first-he'), 'דנה');
    expectNotStarred(byId(host, 'n-first-en'));
    expectNotStarred(byId(host, 'n-last-en'));
    // a language that has text needs both of its parts
    expectStarred(byId(host, 'n-first-he'));
    expectStarred(byId(host, 'n-last-he'));
    await typeInto(byId(host, 'n-first-he'), '');
    for (const p of PARTS) expectStarred(byId(host, `n-${p}`));
  });

  it('all_four_names_are_starred_when_empty_under_the_both_rule', () => {
    const host = inHe(<Names rule="both" />);
    for (const p of PARTS) expectStarred(byId(host, `n-${p}`));
  });

  it('names_have_no_star_by_default_until_a_language_has_text', async () => {
    const host = inHe(<NameFields testIdPrefix="n" value={{ ...NONE, firstEn: 'Dana' }} onChange={() => {}} shown={null} />);
    expectNotStarred(byId(host, 'n-first-he'));
    expectNotStarred(byId(host, 'n-last-he'));
    // a started language needs both parts
    expectStarred(byId(host, 'n-first-en'));
    expectStarred(byId(host, 'n-last-en'));
  });
});
