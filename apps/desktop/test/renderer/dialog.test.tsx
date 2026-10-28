// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { Dialog } from '../../src/renderer/ui/Dialog';
import { cleanup, render, stubMatchMedia } from './helpers';

// jsdom has no <dialog> behaviour: give it the two methods the component calls, with the platform's state change.
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
});
const close = vi.fn(function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
});

beforeEach(() => {
  stubMatchMedia(() => false);
  showModal.mockClear();
  close.mockClear();
  Object.assign(HTMLDialogElement.prototype, { showModal, close });
});
afterEach(cleanup);

const mount = (props: { closeDisabled?: boolean; onClose?: () => void } = {}) =>
  render(
    <Providers me={{ language: 'en', form_of_address: null }}>
      <Dialog open title="Pending write" onClose={props.onClose ?? (() => {})} closeDisabled={props.closeDisabled ?? false}>
        body
      </Dialog>
    </Providers>,
  );

describe('Dialog while a write is pending', () => {
  it('a repeated Esc (a cancel event Chromium will not let us cancel) does not close it', async () => {
    const onClose = vi.fn();
    const host = mount({ closeDisabled: true, onClose });
    const dialog = host.querySelector('dialog')!;
    expect(showModal).toHaveBeenCalledTimes(1);

    // First Esc: cancelable, so the handler prevents it.
    const first = new Event('cancel', { cancelable: true });
    await act(async () => void dialog.dispatchEvent(first));
    expect(first.defaultPrevented).toBe(true);

    // Second Esc: not cancelable, so the platform goes on to close the dialog and fires `close`.
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: false }));
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(showModal).toHaveBeenCalledTimes(2);
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('Esc closes it when nothing is pending', async () => {
    const onClose = vi.fn();
    const host = mount({ onClose });
    const dialog = host.querySelector('dialog')!;
    await act(async () => {
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(showModal).toHaveBeenCalledTimes(1);
  });
});
