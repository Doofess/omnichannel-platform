// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { CodeBoxes } from '../../../src/renderer/auth/CodeBoxes';
import { CodeEntry } from '../../../src/renderer/auth/CodeEntry';
import { codeScreenActions } from '../../../src/renderer/auth/support';
import { cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { okResult, problem } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

const initial = { challengeId: 'ch-1', resendAfter: new Date(Date.now() + 60_000).toISOString() };

async function mount(verify: (id: string, code: string) => Promise<unknown>, knownNumber = false) {
  const onVerified = vi.fn();
  const v = vi.fn(verify);
  const host = render(
    <Providers>
      <CodeEntry initial={initial} start={vi.fn()} verify={v as never} onVerified={onVerified} knownNumber={knownNumber} />
    </Providers>,
  );
  await flush();
  const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];
  return { host, boxes, verify: v, onVerified };
}

describe('code boxes', () => {
  it('masked_boxes_are_password_inputs_without_autofill', async () => {
    const host = render(
      <Providers>
        <CodeBoxes length={4} value="" masked label="auth.pin.box" onChange={vi.fn()} onComplete={vi.fn()} />
      </Providers>,
    );
    await flush();
    const boxes = [...host.querySelectorAll<HTMLInputElement>('input')];
    expect(boxes).toHaveLength(4);
    expect(boxes.map((b) => b.type)).toEqual(['password', 'password', 'password', 'password']);
    expect(boxes.map((b) => b.autocomplete)).toEqual(['off', 'off', 'off', 'off']);
    expect(boxes[0]?.getAttribute('aria-label')).toBe('PIN digit 1');
  });
});

describe('code entry', () => {
  it('paste of 123456 fills six boxes and submits', async () => {
    const { boxes, verify, onVerified } = await mount(async () => okResult({ remembered: true }));
    await pasteInto(boxes()[0], '123456');
    expect(boxes().map((b) => b.value).join('')).toBe('123456');
    expect(verify).toHaveBeenCalledWith('ch-1', '123456');
    expect(onVerified).toHaveBeenCalled();
  });

  it('wrong code clears the boxes and shows the error', async () => {
    const { host, boxes } = await mount(async () => problem('CHALLENGE_INVALID'));
    await pasteInto(boxes()[0], '111111');
    expect(boxes().every((b) => b.value === '')).toBe(true);
    expect(host.textContent).toContain('The code is wrong, or the number is not registered with us. Try again or ask at reception.');
  });

  it('a_known_number_reads_the_plain_wrong_code', async () => {
    const hint = 'The code is wrong, or the number is not registered with us. Try again or ask at reception.';
    const plain = 'The code is wrong. Check it and try again.';
    const known = await mount(async () => problem('CHALLENGE_INVALID'), true);
    await pasteInto(known.boxes()[0], '111111');
    expect(known.host.textContent).toContain(plain);
    expect(known.host.textContent).not.toContain(hint);
    cleanup();
    const unknown = await mount(async () => problem('CHALLENGE_INVALID'));
    await pasteInto(unknown.boxes()[0], '111111');
    expect(unknown.host.textContent).toContain(hint);
    expect(unknown.host.textContent).not.toContain(plain);
    cleanup();
    const limited = await mount(async () => problem('RATE_LIMITED', 429, { retryAfterSeconds: 600 }), true);
    await pasteInto(limited.boxes()[0], '222222');
    expect(limited.host.textContent).toContain('10 min');
    expect(limited.host.textContent).not.toContain(plain);
  });

  it('rate limited shows the wait in minutes', async () => {
    const { host, boxes } = await mount(async () => problem('RATE_LIMITED', 429, { retryAfterSeconds: 600 }));
    await pasteInto(boxes()[0], '222222');
    expect(host.textContent).toContain('10 min');
  });
});

describe('codeScreenActions', () => {
  it.each([
    [{ sends: 1, waitLeft: 30, deskAvailable: true }, { resend: true, desk: false }],
    [{ sends: 1, waitLeft: 0, deskAvailable: true }, { resend: true, desk: false }],
    [{ sends: 2, waitLeft: 30, deskAvailable: true }, { resend: false, desk: false }],
    [{ sends: 2, waitLeft: 0, deskAvailable: true }, { resend: false, desk: true }],
    [{ sends: 5, waitLeft: 0, deskAvailable: false }, { resend: true, desk: false }],
  ])('%j gives %j', (input, expected) => {
    expect(codeScreenActions(input)).toEqual(expected);
  });
});
