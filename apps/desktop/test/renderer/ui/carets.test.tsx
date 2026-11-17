// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { MonthStepper } from '../../../src/renderer/sales/MonthStepper';
import { cleanup, render } from '../helpers';
import { pointsTo } from './pointing';

afterEach(cleanup);

describe('previous and next carets follow the reading direction (D445)', () => {
  it.each([
    ['he', 'right', 'left'],
    ['en', 'left', 'right'],
  ] as const)('the_month_stepper_in_%s_points_%s_back_and_%s_forward', (language, back, forward) => {
    const host = render(
      <Providers me={{ language, form_of_address: null }}>
        <MonthStepper label="From" value="2026-11" onChange={() => {}} />
      </Providers>,
    );
    const [prev, next] = [...host.querySelectorAll('button svg')];
    expect(pointsTo(prev!)).toBe(back);
    expect(pointsTo(next!)).toBe(forward);
  });
});
