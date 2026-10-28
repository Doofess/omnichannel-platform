// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { IdleWarning } from '../../../src/renderer/auth/IdleWarning';
import { buttonByText, click, cleanup, render, setNavigatorLanguage, stubMatchMedia } from '../helpers';
import { installAuth } from './fakeAuth';

beforeEach(() => {
  setNavigatorLanguage('en-US');
  stubMatchMedia(() => false);
});
afterEach(cleanup);

describe('idle warning', () => {
  it('counts down from the warning and stay cancels it', async () => {
    const { idle } = installAuth();
    let fire: (n: number) => void = () => {};
    idle.onWarning.mockImplementation(((cb: (n: number) => void) => {
      fire = cb;
      return () => {};
    }) as never);
    const host = render(
      <Providers>
        <IdleWarning />
      </Providers>,
    );
    act(() => fire(60));
    expect(host.textContent).toContain('60 s');
    await click(buttonByText(host, 'Stay signed in'));
    expect(idle.stay).toHaveBeenCalled();
  });
});
