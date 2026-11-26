// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { PhoneSignIn } from '../../../src/renderer/auth/PhoneSignIn';
import { useSendCounts } from '../../../src/renderer/auth/support';
import { buttonByText, click, cleanup, flush, pasteInto, render, setNavigatorLanguage, stubMatchMedia, typeInto } from '../helpers';
import { branchLink, installAuth, okResult, problem } from './fakeAuth';

const PHONE = '+972509700001';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** SignIn owns the one count in the app; the test harness does the same. */
function Harness({ onSignedIn, onDesk }: { onSignedIn: (id: string) => void; onDesk: (p: string, why: 'asked' | 'required') => void }) {
  const counts = useSendCounts();
  return <PhoneSignIn counts={counts} onSignedIn={onSignedIn} onDesk={onDesk} />;
}

async function mount(over: Record<string, unknown> = {}, link: string | null | 'fail' = null) {
  const fake = installAuth(over);
  const read = branchLink(link);
  const signedIn: string[] = [];
  const desk: unknown[] = [];
  const host = render(
    <Providers>
      <Harness onSignedIn={(id) => signedIn.push(id)} onDesk={(p, why) => desk.push([p, why])} />
    </Providers>,
  );
  await flush(3);
  return { host, ...fake, signedIn, desk, read };
}

/** Types the number and presses the send button (the primary button, so the test does not depend on the language). */
async function sendCode(host: HTMLElement) {
  await typeInto(host.querySelector('input[type="tel"]'), '0509700001');
  await click(host.querySelector('.auth-actions .btn-primary'));
}

const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')];

function expectMark(button: HTMLButtonElement | null, variant: string) {
  expect(button).not.toBeNull();
  expect(button!.querySelector('[data-mark="whatsapp"]')).not.toBeNull();
  expect(button!.classList.contains(variant)).toBe(true);
  expect(button!.classList.contains('btn-whatsapp')).toBe(false);
}

describe('phone sign-in', () => {
  it('a_wrong_code_on_the_phone_step_reads_the_one_hint', async () => {
    const { host } = await mount({ signInVerify: async () => problem('CHALLENGE_INVALID', 400) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(host.textContent).toContain('The code is wrong, or the number is not registered with us. Try again or ask at reception.');
    expect(host.textContent).not.toContain('Check it and try again');
  });

  it('the_send_and_resend_buttons_carry_the_WhatsApp_mark_in_their_own_colours (D495)', async () => {
    const { host } = await mount();
    const send = host.querySelector<HTMLButtonElement>('.auth-actions .btn-primary');
    expectMark(send, 'btn-primary');
    expect(send!.textContent!.trim()).toBe('Send code by WhatsApp');
    await sendCode(host);
    const resend = buttonByText(host, 'Resend code');
    expectMark(resend, 'btn-secondary');
    expect(resend!.textContent!.trim()).toBe('Resend code');
    expect(buttonByText(host, 'Verify')?.querySelector('[data-mark]') ?? null).toBeNull();
  });

  it('a_code_signs_in', async () => {
    setNavigatorLanguage('he-IL');
    const { host, auth, signedIn } = await mount();
    await sendCode(host);
    expect(auth.signInStart).toHaveBeenCalledWith(PHONE, 'he');
    await pasteInto(boxes(host)[0], '483920');
    expect(auth.signInVerify).toHaveBeenCalledWith('sc-1', '483920');
    expect(signedIn).toEqual(['acc-1']);
  });

  const wait = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    await flush();
  };
  const RECEPTION = "Didn't get a code? Verify at reception";
  // Every code asks for a 30 s wait, counted from the moment it is sent.
  const shortWait = () => ({
    signInStart: async () => okResult({ challengeId: 'sc-1', resendAfter: new Date(Date.now() + 30_000).toISOString() }),
  });

  it('reception_replaces_resend_after_the_second_code_wait', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { host, desk, auth } = await mount(shortWait());
    await sendCode(host);
    expect(buttonByText(host, RECEPTION)).toBeNull();
    await wait(31_000);
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
    expect(buttonByText(host, RECEPTION)).toBeNull();
    await click(buttonByText(host, 'Resend code'));
    expect(auth.signInStart).toHaveBeenCalledTimes(2);
    expect(buttonByText(host, 'Resend code')).toBeNull();
    expect(host.textContent).toContain('You can try again in');
    expect(buttonByText(host, RECEPTION)).toBeNull();
    await wait(61_000);
    const button = buttonByText(host, RECEPTION);
    expect(button).not.toBeNull();
    expect(buttonByText(host, 'Resend code')).toBeNull();
    await click(button);
    expect(desk).toEqual([[PHONE, 'asked']]);
  });

  it('a_further_send_refused_for_too_many_attempts_offers_reception_at_once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { host, desk, auth } = await mount(shortWait());
    await sendCode(host);
    await wait(31_000);
    auth.signInStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429, { retryAfterSeconds: 600 }));
    await click(buttonByText(host, 'Resend code'));
    expect(auth.signInStart).toHaveBeenCalledTimes(2);
    expect(buttonByText(host, 'Resend code')).toBeNull();
    expect(host.textContent).toContain('10 min');
    const button = buttonByText(host, RECEPTION);
    expect(button).not.toBeNull();
    await click(button);
    expect(desk).toEqual([[PHONE, 'asked']]);
  });

  it('change_number_and_the_same_number_counts', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { host } = await mount(shortWait());
    await sendCode(host);
    await wait(31_000);
    await click(buttonByText(host, 'Change number'));
    await sendCode(host);
    expect(buttonByText(host, 'Resend code')).toBeNull();
    await wait(61_000);
    expect(buttonByText(host, RECEPTION)).not.toBeNull();
  });

  it('a_refused_send_to_the_number_a_code_just_went_to_explains_the_wait (D497)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { host, auth } = await mount(shortWait());
    await sendCode(host);
    await click(buttonByText(host, 'Change number'));
    auth.signInStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429, { retryAfterSeconds: 42 }));
    await sendCode(host);
    const line = () => host.querySelector('[data-testid="already-sent"]');
    const send = () => host.querySelector<HTMLButtonElement>('.auth-actions .btn-primary');
    expect(line()?.textContent).toBe('A code was already sent to this number. You can ask for a new one in 42 s');
    expect(send()!.disabled).toBe(true);
    expect(host.textContent).not.toContain('Too many attempts');
    await wait(10_000);
    expect(line()?.textContent).toContain('in 32 s');
    await wait(32_000);
    expect(line()).toBeNull();
    expect(send()!.disabled).toBe(false);
  });

  it('a_refused_send_to_a_number_never_sent_to_keeps_the_too_many_attempts_text', async () => {
    const { host, auth } = await mount();
    auth.signInStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429, { retryAfterSeconds: 42 }));
    await sendCode(host);
    expect(host.textContent).toContain('Too many attempts');
    expect(host.querySelector('[data-testid="already-sent"]')).toBeNull();
  });

  // D498: a code "early" went out (resend wait 90 s, expiry 5 min); the person changed the number and sent again: refused for 42 s.
  const earlyCode = () => ({
    signInStart: async () =>
      okResult({
        challengeId: 'early',
        resendAfter: new Date(Date.now() + 90_000).toISOString(),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
  });
  async function refusedAfterACode(over: { retry?: number | null;beforeChange?: (m: Awaited<ReturnType<typeof mount>>) => Promise<void>; changeNumber?: boolean } = {}) {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const m = await mount(earlyCode());
    await sendCode(m.host);
    await over.beforeChange?.(m);
    if (over.changeNumber !== false) await click(buttonByText(m.host, 'Change number'));
    m.auth.signInStart.mockResolvedValueOnce(
      over.retry === null ? problem('RATE_LIMITED', 429) : problem('RATE_LIMITED', 429, { retryAfterSeconds: over.retry ?? 42 }),
    );
    await sendCode(m.host);
    return m;
  }
  const lineOf = (host: HTMLElement) => host.querySelector('[data-testid="already-sent"]');
  const typedSend = async (host: HTMLElement, number: string) => {
    await typeInto(host.querySelector('input[type="tel"]'), number);
  };

  it('a_long_refusal_after_a_code_is_the_too_many_attempts_text_with_no_got_code (review A)', async () => {
    const { host } = await refusedAfterACode({ retry: 3540 });
    expect(lineOf(host)).toBeNull();
    expect(gotCode(host)).toBeNull();
    expect(host.textContent).toContain('59 min');
  });

  it('a_refusal_without_a_retry_after_is_the_generic_text_with_no_got_code (review round 2)', async () => {
    const { host } = await refusedAfterACode({ retry: null });
    expect(lineOf(host)).toBeNull();
    expect(gotCode(host)).toBeNull();
    expect(host.textContent).toContain('Too many attempts');
  });

  it('a_number_that_does_not_parse_during_the_wait_shows_the_invalid_error_and_sends_nothing (review round 2)', async () => {
    const { host, auth } = await refusedAfterACode();
    const calls = auth.signInStart.mock.calls.length;
    for (const typedValue of ['', '05']) {
      await typedSend(host, typedValue);
      const send = host.querySelector<HTMLButtonElement>('.auth-actions .btn-primary');
      expect(send!.disabled).toBe(false);
      await click(send);
      expect(host.textContent).toContain('The phone number is not valid');
      expect(auth.signInStart.mock.calls.length).toBe(calls);
    }
  });

  it('a_code_that_was_tried_is_not_offered_again (review B)', async () => {
    const { host } = await refusedAfterACode({
      beforeChange: async (m) => {
        m.auth.signInVerify.mockResolvedValueOnce(problem('CHALLENGE_INVALID', 400));
        await pasteInto(boxes(m.host)[0], '483920');
      },
    });
    expect(lineOf(host)).not.toBeNull();
    expect(gotCode(host)).toBeNull();
  });

  it('a_spent_code_is_not_offered_after_a_refused_resend (review B)', async () => {
    const { host } = await refusedAfterACode({
      changeNumber: false,
      beforeChange: async (m) => {
        m.auth.signInVerify.mockResolvedValueOnce(problem('ACCOUNT_DISABLED', 403));
        await pasteInto(boxes(m.host)[0], '483920');
      },
    });
    expect(lineOf(host)).not.toBeNull();
    expect(gotCode(host)).toBeNull();
  });

  it('typing_another_number_hides_the_line_and_the_button_and_sends_there (review C)', async () => {
    const { host, auth } = await refusedAfterACode();
    const send = () => host.querySelector<HTMLButtonElement>('.auth-actions .btn-primary');
    expect(send()!.disabled).toBe(true);
    await typedSend(host, '0509700002');
    expect(lineOf(host)).toBeNull();
    expect(gotCode(host)).toBeNull();
    expect(send()!.disabled).toBe(false);
    await typedSend(host, '0509700001');
    expect(lineOf(host)).not.toBeNull();
    expect(gotCode(host)).not.toBeNull();
    expect(send()!.disabled).toBe(true);
    await typedSend(host, '0509700002');
    await click(send());
    expect(auth.signInStart).toHaveBeenLastCalledWith('+972509700002', 'en');
    expect(boxes(host).length).toBeGreaterThan(0);
  });
  const gotCode = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-testid="got-code"]');

  it('i_got_the_code_returns_to_the_earlier_challenge (D498)', async () => {
    const { host, auth } = await refusedAfterACode();
    expect(gotCode(host)?.textContent?.trim()).toBe('I got the code');
    await click(gotCode(host));
    expect(boxes(host).length).toBeGreaterThan(0);
    expect(boxes(host).every((b) => b.value === '')).toBe(true);
    expect(host.querySelector('[data-testid="already-sent"]')).toBeNull();
    await pasteInto(boxes(host)[0], '483920');
    expect(auth.signInVerify).toHaveBeenCalledWith('early', '483920');
  });

  it('i_got_the_code_stays_after_the_already_sent_wait_ends (D498)', async () => {
    const { host } = await refusedAfterACode();
    expect(gotCode(host)).not.toBeNull();
    await wait(43_000);
    expect(host.querySelector('[data-testid="already-sent"]')).toBeNull();
    expect(gotCode(host)).not.toBeNull();
  });

  it('i_got_the_code_goes_when_the_earlier_code_expires (D498)', async () => {
    const { host } = await refusedAfterACode();
    expect(gotCode(host)).not.toBeNull();
    await wait(301_000);
    expect(gotCode(host)).toBeNull();
  });

  it('i_got_the_code_continues_the_earlier_resend_wait (D498)', async () => {
    const { host } = await refusedAfterACode();
    await wait(30_000);
    await click(gotCode(host));
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(true);
    await wait(61_000);
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
  });

  it('no_i_got_the_code_for_a_number_never_sent_to (D498)', async () => {
    const { host, auth } = await mount();
    auth.signInStart.mockResolvedValueOnce(problem('RATE_LIMITED', 429, { retryAfterSeconds: 42 }));
    await sendCode(host);
    expect(gotCode(host)).toBeNull();
  });

  it('another_number_starts_over', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { host } = await mount(shortWait());
    await sendCode(host);
    await wait(31_000);
    await click(buttonByText(host, 'Change number'));
    await typeInto(host.querySelector('input[type="tel"]'), '0509700002');
    await click(host.querySelector('.auth-actions .btn-primary'));
    expect(buttonByText(host, 'Resend code')).not.toBeNull();
    await wait(31_000);
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
    expect(buttonByText(host, RECEPTION)).toBeNull();
  });

  it('desk_required_opens_reception_at_once', async () => {
    const { host, desk } = await mount({ signInVerify: async () => problem('DESK_SIGN_IN_REQUIRED', 403) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(desk).toEqual([[PHONE, 'required']]);
  });

  it('a_lost_verify_answer_asks_for_a_new_code', async () => {
    const { host } = await mount({ signInVerify: async () => ({ ok: false, network: true }) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(host.textContent).toContain('We could not check the code. Request a new one.');
    expect(buttonByText(host, 'Resend code')?.disabled).toBe(false);
    expect(boxes(host).filter((b) => b.value !== '').length).toBe(0);
  });

  it('a_disabled_account_spends_the_code', async () => {
    const { host, auth, signedIn } = await mount({ signInVerify: async () => problem('ACCOUNT_DISABLED', 403) });
    await sendCode(host);
    await pasteInto(boxes(host)[0], '483920');
    expect(host.querySelector('input[type="tel"]')).not.toBeNull();
    expect(boxes(host)).toHaveLength(0);
    expect(host.textContent).toContain('This account is turned off. Contact reception.');
    expect(auth.signInVerify).toHaveBeenCalledTimes(1);
    expect(signedIn).toEqual([]);
  });

  it('the sign-in screen has no WhatsApp link', async () => {
    const { host } = await mount({}, 'https://wa.me/972501234567');
    expect(host.querySelector('a[href^="https://wa.me"], a[href*="whatsapp"]')).toBeNull();
    expect(host.querySelector('.auth-actions a')).toBeNull();
  });
});

describe('the sign-in phone field (S16)', () => {
  it('starts empty with the example, and typed digits are sent as E.164', async () => {
    const { host, auth } = await mount();
    const field = host.querySelector<HTMLInputElement>('input[type="tel"]')!;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('050-123-4567');
    await typeInto(field, '0501234567');
    expect(field.value).toBe('050-123-4567');
    await click(host.querySelector('.auth-actions .btn-primary'));
    expect(auth.signInStart).toHaveBeenCalledWith('+972501234567', 'en');
  });
});
