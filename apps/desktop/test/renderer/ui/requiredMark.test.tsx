// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { GenderBirthFields } from '../../../src/renderer/ui/GenderBirthFields';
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

function Names({ rule }: { rule: 'oneOf' | 'both' }) {
  const [he, setHe] = useState('');
  const [en, setEn] = useState('');
  return <NameFields testIdPrefix="n" he={he} en={en} onHe={setHe} onEn={setEn} shown={null} rule={rule} />;
}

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

  it('one_of_two_names_lose_the_star_on_the_other_field_while_one_has_text', async () => {
    const host = inHe(<Names rule="oneOf" />);
    expectStarred(byId(host, 'n-he'));
    expectStarred(byId(host, 'n-en'));
    await typeInto(byId(host, 'n-he'), 'דנה');
    expectNotStarred(byId(host, 'n-en'));
    expectStarred(byId(host, 'n-he'));
    await typeInto(byId(host, 'n-he'), '');
    expectStarred(byId(host, 'n-en'));
  });

  it('both_names_are_starred_when_filled_under_the_both_rule', async () => {
    const host = inHe(<Names rule="both" />);
    await typeInto(byId(host, 'n-he'), 'דנה');
    await typeInto(byId(host, 'n-en'), 'Dana');
    expectStarred(byId(host, 'n-he'));
    expectStarred(byId(host, 'n-en'));
  });

  it('names_have_no_star_by_default', () => {
    const host = inHe(<NameFields testIdPrefix="n" he="" en="" onHe={() => {}} onEn={() => {}} shown={null} />);
    expectNotStarred(byId(host, 'n-he'));
    expectNotStarred(byId(host, 'n-en'));
  });

  it('gender_and_birth_date_are_starred_only_when_required_and_not_disabled', () => {
    const fields = (props: { required?: boolean; disabled?: boolean }) => (
      <GenderBirthFields testIdPrefix="g" gender={null} birth="" onGender={() => {}} onBirth={() => {}} {...props} />
    );
    let host = inHe(fields({ required: true }));
    expectStarred(byId(host, 'g-birth-date'));
    expectStarred(host.querySelector<HTMLElement>('[role="group"]'));
    cleanup();
    host = inHe(fields({ required: true, disabled: true }));
    expectNotStarred(byId(host, 'g-birth-date'));
    expectNotStarred(host.querySelector<HTMLElement>('[role="group"]'));
    cleanup();
    host = inHe(fields({}));
    expectNotStarred(byId(host, 'g-birth-date'));
    expectNotStarred(host.querySelector<HTMLElement>('[role="group"]'));
  });
});
