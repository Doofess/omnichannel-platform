// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { PhoneField } from '../../../src/renderer/ui/PhoneField';
import { cleanup, click, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => cleanup());

const seen: string[] = [];

function Harness({ start = '' }: { start?: string }) {
  const [v, setV] = useState(start);
  return (
    <Providers>
      <PhoneField
        label="Phone"
        value={v}
        onValueChange={(h) => {
          seen.push(h);
          setV(h);
        }}
      />
    </Providers>
  );
}

const mount = (start = '') => {
  seen.length = 0;
  const host = render(<Harness start={start} />);
  return { host, input: host.querySelector('input')! };
};

/** One edit the way a browser reports it: the new text and the caret after it, then the input event. */
async function edit(el: HTMLInputElement, text: string, caret: number) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.setSelectionRange(caret, caret);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Types characters one by one at the caret, as a person does. */
async function typeKeys(el: HTMLInputElement, keys: string) {
  for (const k of keys) {
    const s = el.selectionStart ?? el.value.length;
    await edit(el, el.value.slice(0, s) + k + el.value.slice(el.selectionEnd ?? s), s + 1);
  }
}

async function key(el: HTMLInputElement, name: string, init: KeyboardEventInit = {}) {
  let event!: KeyboardEvent;
  await act(async () => {
    event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(event);
  });
  return event;
}

/** A caller that keeps its value whatever the field reports, with a button that renders it again. */
function Ignoring() {
  const [n, setN] = useState(0);
  return (
    <Providers>
      <PhoneField label="Phone" value="0501234567" onValueChange={() => {}} {...(n > 0 ? { error: 'again' } : {})} />
      <button type="button" onClick={() => setN(n + 1)}>
        again
      </button>
    </Providers>
  );
}

describe('PhoneField (S16)', () => {
  it('typing key by key shows the dashes and holds the digits', async () => {
    const { input } = mount();
    await typeKeys(input, '0501234567');
    expect(input.value).toBe('050-123-4567');
    expect(seen.at(-1)).toBe('0501234567');
  });

  it('shows the grey example while empty, left to right under the Hebrew provider', () => {
    setNavigatorLanguage('he-IL');
    const { input } = mount();
    expect(input.placeholder).toBe('050-123-4567');
    expect(input.dir).toBe('ltr');
    expect(input.type).toBe('tel');
  });

  it('a seed with dashes still shows right', () => {
    expect(mount('050-123-4567').input.value).toBe('050-123-4567');
  });

  it('typing in the middle keeps the caret after the typed digit', async () => {
    const { input } = mount('0501234567');
    await edit(input, '050-129' + '3-4567', 7);
    expect(input.value).toBe('050-129-34567');
    expect(input.selectionStart).toBe(7);
  });

  it('Backspace just after a dash deletes the digit before the dash', async () => {
    const { input } = mount('0501234567');
    input.setSelectionRange(4, 4);
    const e = await key(input, 'Backspace');
    expect(e.defaultPrevented).toBe(true);
    expect(input.value).toBe('051-234-567');
    expect(input.selectionStart).toBe(2);
  });

  it('Delete just before a dash deletes the digit after the dash', async () => {
    const { input } = mount('0501234567');
    input.setSelectionRange(3, 3);
    await key(input, 'Delete');
    expect(input.value).toBe('050-234-567');
    expect(input.selectionStart).toBe(3);
  });

  it('a typed dash or letter changes neither the text nor the caret', async () => {
    const { input } = mount('0501234567');
    await edit(input, '050-1-23-4567', 6);
    expect(input.value).toBe('050-123-4567');
    expect(input.selectionStart).toBe(5);
    await edit(input, '050-a123-4567', 5);
    expect(input.value).toBe('050-123-4567');
    expect(input.selectionStart).toBe(3);
  });

  it('a pasted number with marks and a maqaf shows the dashes', async () => {
    const { input } = mount();
    await edit(input, '‎050‑123 4567', 14);
    expect(input.value).toBe('050-123-4567');
    expect(seen.at(-1)).toBe('0501234567');
  });

  it('the caller ref reaches the input and onBlur still fires', async () => {
    let blurred = 0;
    let got: HTMLInputElement | null = null;
    const host = render(
      <Providers>
        <PhoneField
          label="Phone"
          value=""
          onValueChange={() => {}}
          ref={(el) => {
            got = el;
          }}
          onBlur={() => {
            blurred += 1;
          }}
        />
      </Providers>,
    );
    const input = host.querySelector('input')!;
    expect(got).toBe(input);
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(blurred).toBe(1);
  });

  it('Ctrl+Backspace, Alt+Backspace and Ctrl+Delete next to a dash are left to the browser', async () => {
    const { input } = mount('0501234567');
    for (const [name, init] of [['Backspace', { ctrlKey: true }], ['Backspace', { altKey: true }], ['Delete', { ctrlKey: true }]] as const) {
      input.setSelectionRange(name === 'Backspace' ? 4 : 3, name === 'Backspace' ? 4 : 3);
      const e = await key(input, name, init);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(seen).toEqual([]);
    expect(input.value).toBe('050-123-4567');
  });

  it('a caret kept for a value the caller did not take is not applied on a later render', async () => {
    const host = render(<Ignoring />);
    const input = host.querySelector('input')!;
    await edit(input, '050-129' + '3-4567', 7);
    input.setSelectionRange(0, 0);
    await click(host.querySelector('button'));
    expect(host.textContent).toContain('again');
    expect(input.selectionStart).toBe(0);
  });
});
