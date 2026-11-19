// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Switch } from '../../../src/renderer/ui/Switch';
import { cleanup, click, render } from '../helpers';

afterEach(cleanup);

describe('the switch', () => {
  it('a_switch_is_a_button_with_role_switch_and_aria_checked', () => {
    const host = render(
      <>
        <Switch checked onChange={() => {}} testId="on">
          Came
        </Switch>
        <Switch checked={false} onChange={() => {}} testId="off">
          Didn't come
        </Switch>
      </>,
    );
    const on = host.querySelector<HTMLButtonElement>('[data-testid="on"]')!;
    const off = host.querySelector<HTMLButtonElement>('[data-testid="off"]')!;
    expect(on.tagName).toBe('BUTTON');
    expect(on.getAttribute('type')).toBe('button');
    expect(on.getAttribute('role')).toBe('switch');
    expect(on.getAttribute('aria-checked')).toBe('true');
    expect(off.getAttribute('aria-checked')).toBe('false');
    // the label is the accessible name; the track and thumb are decoration
    expect(on.textContent).toBe('Came');
    expect(on.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it('clicking_or_Space_calls_onChange_with_the_opposite_value', async () => {
    const onChange = vi.fn();
    const host = render(
      <Switch checked={false} onChange={onChange}>
        Joined
      </Switch>,
    );
    const button = host.querySelector<HTMLButtonElement>('button')!;
    await click(button);
    expect(onChange).toHaveBeenLastCalledWith(true);
    // Space and Enter press a native button, which fires click; jsdom does not synthesise that from a key event.
    await act(async () => {
      button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      button.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      button.click();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    cleanup();
    const on = vi.fn();
    const host2 = render(
      <Switch checked onChange={on}>
        Joined
      </Switch>,
    );
    await click(host2.querySelector('button'));
    expect(on).toHaveBeenCalledWith(false);
  });

  it('a_disabled_switch_does_not_call_onChange', async () => {
    const onChange = vi.fn();
    const host = render(
      <Switch checked={false} onChange={onChange} disabled>
        Joined
      </Switch>,
    );
    const button = host.querySelector<HTMLButtonElement>('button')!;
    expect(button.disabled).toBe(true);
    await click(button);
    expect(onChange).not.toHaveBeenCalled();
  });
});
