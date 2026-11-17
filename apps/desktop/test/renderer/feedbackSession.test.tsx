// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../src/renderer/app/Providers';
import { useFeedback } from '../../src/renderer/ui/FeedbackDialog';
import { click, stubMatchMedia } from './helpers';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  stubMatchMedia(() => false);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function Booker() {
  const feedback = useFeedback();
  return (
    <button data-testid="done" onClick={() => feedback.success('Booked', ['Dana Levi, 10:00'])}>
      done
    </button>
  );
}

const show = (sessionKey: string | null) => act(() => root!.render(<Providers sessionKey={sessionKey}><Booker /></Providers>));
const summary = () => host!.querySelector('.feedback');

describe('the summary window belongs to the signed-in session', () => {
  it('stays open while the same account is signed in', async () => {
    show('acc-1');
    await click(host!.querySelector('[data-testid="done"]'));
    expect(summary()?.textContent).toContain('Dana Levi');
    expect(summary()?.querySelector('.feedback-mark svg')?.getAttribute('data-icon')).toBe('check');
    // On its own accent disc the tick draws its outline only (D445).
    expect(summary()?.querySelectorAll('.feedback-mark svg path')).toHaveLength(1);
    expect(summary()?.querySelector('.feedback-mark svg path[opacity]')).toBeNull();
    show('acc-1');
    expect(summary()).not.toBeNull();
  });

  it('closes when the session ends, so the next person at the desk does not see it', async () => {
    show('acc-1');
    await click(host!.querySelector('[data-testid="done"]'));
    expect(summary()).not.toBeNull();
    show(null);
    expect(summary()).toBeNull();
  });

  it('closes when another account signs in', async () => {
    show('acc-1');
    await click(host!.querySelector('[data-testid="done"]'));
    show('acc-2');
    expect(summary()).toBeNull();
  });
});
