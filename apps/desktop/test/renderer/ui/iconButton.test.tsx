// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IconButton } from '../../../src/renderer/ui/IconButton';
import { cleanup, click, render } from '../helpers';

afterEach(cleanup);

describe('IconButton (S14)', () => {
  it('has_its_label_only_as_aria_label_and_draws_the_outline_alone', () => {
    const button = render(<IconButton icon="check" label="Approve the request for Dana" onClick={() => {}} />).querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Approve the request for Dana');
    expect(button.textContent).toBe('');
    expect(button.hasAttribute('title')).toBe(false);
    expect(button.classList.contains('btn-secondary')).toBe(true);
    expect(button.classList.contains('btn-round')).toBe(true);
    expect(button.querySelector('[data-icon="check"]')).not.toBeNull();
    expect(button.querySelectorAll('path')).toHaveLength(1);
  });

  it('the_primary_variant_is_the_accent_button', () => {
    const button = render(<IconButton icon="check" variant="primary" label="Approve" onClick={() => {}} />).querySelector('button')!;
    expect(button.classList.contains('btn-primary')).toBe(true);
  });

  it('passes_other_attributes_through_and_clicks_unless_disabled', async () => {
    const onClick = vi.fn();
    const host = render(<IconButton icon="x" label="Reject" onClick={onClick} data-testid="rej" />);
    expect(host.querySelector('[data-testid="rej"]')).not.toBeNull();
    await click(host.querySelector('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
    cleanup();
    expect(render(<IconButton icon="x" label="Reject" onClick={onClick} disabled />).querySelector('button')!.disabled).toBe(true);
  });
});
