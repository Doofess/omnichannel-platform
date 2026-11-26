// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../../src/renderer/app/App';
import { installAuth } from '../auth/fakeAuth';
import { buttonByText, cleanup, click, flush, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { installUpdate, status } from './fakeUpdate';

// jsdom has no <dialog> behaviour: give it the two methods the component calls, with the platform's state change.
beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    },
  });
});
afterEach(cleanup);

async function mount(initial: ReturnType<typeof status>, startup = initial) {
  const { auth } = installAuth();
  const fake = installUpdate(initial, startup);
  const host = render(<App />);
  await flush(6);
  return { host, fake, auth };
}
const icon = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-label="Update available"]');
const dialog = (host: HTMLElement) => host.querySelector('dialog[open]');

describe('update icon', () => {
  it('no_icon_when_off_or_none', async () => {
    for (const kind of ['off', 'none', 'checking'] as const) {
      const { host } = await mount(status({ kind }));
      expect(icon(host)).toBeNull();
      cleanup();
    }
  });

  it('icon_appears_when_available', async () => {
    const { host } = await mount(status({ kind: 'available', version: '0.2.0' }));
    expect(icon(host)).not.toBeNull();
    expect(icon(host)!.querySelector('svg')?.getAttribute('data-icon')).toBe('download-simple');
    // On its own accent disc the arrow draws its outline only (D445).
    expect(icon(host)!.querySelectorAll('svg path')).toHaveLength(1);
    expect(icon(host)!.querySelector('svg path[opacity]')).toBeNull();
    expect(host.querySelector('[data-testid="remembered-pick"], input')).not.toBeNull(); // on the sign-in screen
  });

  it('icon_appears_when_the_update_arrives_later', async () => {
    const { host, fake } = await mount(status({ kind: 'none' }));
    expect(icon(host)).toBeNull();
    await act(async () => fake.push(status({ kind: 'available', version: '0.2.0' })));
    expect(icon(host)).not.toBeNull();
  });
});

describe('update dialog', () => {
  it('click_asks_before_anything_downloads', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    expect(dialog(host)?.textContent).toContain('Download version 0.2.0');
    expect(fake.update.install).not.toHaveBeenCalled();
    await click(buttonByText(dialog(host)!, 'Cancel'));
    expect(dialog(host)).toBeNull();
    expect(fake.update.install).not.toHaveBeenCalled();
  });

  it('confirm_installs_and_shows_progress', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    expect(fake.update.install).toHaveBeenCalledTimes(1);
    await act(async () => fake.push(status({ kind: 'downloading', version: '0.2.0', percent: 42 })));
    expect(dialog(host)?.textContent).toContain('42%');
    expect(dialog(host)?.querySelector('progress')?.getAttribute('value')).toBe('42');
    await act(async () => fake.push(status({ kind: 'installing', version: '0.2.0' })));
    expect(dialog(host)?.textContent).toContain('Installing the update…');
  });

  it('download_failure_shows_failed_and_keeps_the_icon', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    await act(async () => fake.push(status({ kind: 'failed', version: '0.2.0' })));
    expect(dialog(host)?.textContent).toContain('The update could not be downloaded.');
    expect(buttonByText(dialog(host)!, 'Update and restart')?.disabled).toBe(false);
    await click(buttonByText(dialog(host)!, 'Cancel'));
    expect(icon(host)).not.toBeNull();
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    expect(fake.update.install).toHaveBeenCalledTimes(2);
  });

  it('the_dialog_closes_while_downloading_and_the_icon_stays', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    await act(async () => fake.push(status({ kind: 'downloading', version: '0.2.0', percent: 42 })));
    // Cancel, Esc and Close are all live; closing only hides the dialog, the download goes on.
    expect(buttonByText(dialog(host)!, 'Cancel')?.disabled).toBe(false);
    expect(buttonByText(dialog(host)!, 'Close')?.disabled).toBe(false);
    const esc = new Event('cancel', { cancelable: true });
    await act(async () => {
      host.querySelector('dialog')!.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(false);
    await click(buttonByText(dialog(host)!, 'Cancel'));
    expect(dialog(host)).toBeNull();
    expect(icon(host)).not.toBeNull();
    expect(fake.update.install).toHaveBeenCalledTimes(1);
    await click(icon(host));
    expect(dialog(host)?.textContent).toContain('42%');
    await click(buttonByText(dialog(host)!, 'Close'));
    expect(dialog(host)).toBeNull();
    expect(icon(host)).not.toBeNull();
  });

  it('installing_stays_in_front_after_the_session_ends', async () => {
    const { host, fake, auth } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    await act(async () => fake.push(status({ kind: 'installing', version: '0.2.0' })));
    // Main signs out before it restarts: the app listens for this and returns to sign-in.
    const ended = (auth.onSessionEnded.mock.calls as unknown as [(r: string) => void][])[0]![0];
    await act(async () => ended('signed_out'));
    await flush();
    expect(dialog(host)?.textContent).toContain('Installing the update…');
  });
});

describe('start-up and required screens', () => {
  it('no_icon_over_the_startup_or_required_screens', async () => {
    const pending = status({ kind: 'available', version: '0.2.0' }, { startup: 'pending' });
    const first = await mount(pending);
    expect(icon(first.host)).toBeNull();
    cleanup();
    const second = await mount(status({ kind: 'available', version: '0.2.0' }, { required: true }));
    expect(second.host.textContent).toContain('Update Required');
    expect(icon(second.host)).toBeNull();
    cleanup();
    const third = await mount(status({ kind: 'available', version: '0.2.0' }));
    expect(icon(third.host)).not.toBeNull();
  });

  it('progress_is_not_nested_in_a_paragraph', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }));
    await click(icon(host));
    await click(buttonByText(dialog(host)!, 'Update and restart'));
    await act(async () => fake.push(status({ kind: 'downloading', version: '0.2.0', percent: 42 })));
    expect(dialog(host)?.querySelector('progress')).not.toBeNull();
    expect(dialog(host)?.querySelector('p div, p progress')).toBeNull();
  });

  it('startup_pending_shows_the_updating_screen_not_sign_in', async () => {
    const pending = status({ kind: 'downloading', version: '0.2.0', percent: 10 }, { startup: 'pending' });
    const { host, fake } = await mount(pending);
    expect(host.textContent).toContain('Updating the App');
    expect(host.querySelector('progress')?.getAttribute('value')).toBe('10');
    expect(host.querySelector('input')).toBeNull();
    await act(async () => fake.push(status({ kind: 'none' }, { startup: 'done' })));
    expect(host.textContent).not.toContain('Updating the App');
    expect(host.querySelector('input')).not.toBeNull();
  });

  it('startup_stays_up_while_installing', async () => {
    const installing = status({ kind: 'installing', version: '0.2.0' }, { startup: 'pending' });
    const { host } = await mount(installing, installing);
    expect(host.textContent).toContain('Updating the App');
    expect(host.textContent).toContain('Installing the update…');
  });

  it('required_replaces_the_app_with_update_required', async () => {
    const { host, fake } = await mount(status({ kind: 'available', version: '0.2.0' }, { required: true }));
    expect(host.textContent).toContain('Update Required');
    expect(host.textContent).toContain('This version is no longer supported.');
    expect(host.querySelector('input')).toBeNull();
    await click(buttonByText(host, 'Update and restart'));
    expect(fake.update.install).toHaveBeenCalledTimes(1);
  });

  it('required_without_a_version_says_none_found_and_retry_checks_the_feed', async () => {
    const { host, fake } = await mount(status({ kind: 'none' }, { required: true }));
    expect(host.textContent).toContain('No update was found.');
    expect(buttonByText(host, 'Update and restart')).toBeNull();
    fake.set(status({ kind: 'available', version: '0.3.0' }, { required: true }));
    await click(buttonByText(host, 'Try again'));
    expect(fake.update.check).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain('No update was found.');
    expect(buttonByText(host, 'Update and restart')).not.toBeNull();
  });

  it('hebrew_strings_render_rtl', async () => {
    setNavigatorLanguage('he-IL');
    const { host } = await mount(status({ kind: 'none' }, { required: true }));
    expect(host.textContent).toContain('נדרש עדכון');
    expect(document.documentElement.dir).toBe('rtl');
  });
});
