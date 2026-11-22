// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditButton } from '../../../src/renderer/ui/EditButton';
import { cleanup, click, render } from '../helpers';

afterEach(cleanup);

describe('EditButton (D496)', () => {
  it('has_its_label_only_as_aria_label', () => {
    const button = render(<EditButton label="Edit details" onClick={() => {}} />).querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Edit details');
    expect(button.textContent).toBe('');
    expect(button.hasAttribute('title')).toBe(false);
    expect(button.classList.contains('btn-primary')).toBe(true);
    expect(button.classList.contains('btn-round')).toBe(true);
    expect(button.querySelector('[data-icon="pencil-simple"]')).not.toBeNull();
  });

  it('is_disabled_when_disabled_and_clicks_otherwise', async () => {
    const onClick = vi.fn();
    const host = render(<EditButton label="Edit details" onClick={onClick} />);
    await click(host.querySelector('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
    cleanup();
    expect(render(<EditButton label="Edit details" onClick={onClick} disabled />).querySelector('button')!.disabled).toBe(true);
  });
});
