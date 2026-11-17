// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { Button } from '../../../src/renderer/ui/Button';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

describe('Button icon (D415)', () => {
  it('an_icon_comes_before_the_text', () => {
    const host = render(<Button icon="add">New</Button>);
    const button = host.querySelector('button')!;
    expect(button.firstElementChild?.getAttribute('data-icon')).toBe('plus');
    expect(button.textContent).toBe('New');
  });

  it('the_edit_icon_is_the_pencil', () => {
    const host = render(<Button icon="edit">Change</Button>);
    expect(host.querySelector('button')!.firstElementChild?.getAttribute('data-icon')).toBe('pencil-simple');
  });

  it('a_busy_button_shows_the_spinner_not_the_icon', () => {
    const host = render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <Button icon="edit" busy>
          Save
        </Button>
      </Providers>,
    );
    expect(host.querySelector('button [data-icon]')).toBeNull();
    expect(host.querySelector('button .spinner')).not.toBeNull();
  });

  it('a_button_without_icon_is_unchanged', () => {
    const host = render(<Button>Plain</Button>);
    expect(host.querySelector('[data-icon]')).toBeNull();
  });
});
