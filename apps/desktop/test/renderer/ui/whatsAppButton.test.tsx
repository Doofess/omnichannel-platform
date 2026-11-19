// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Providers } from '../../../src/renderer/app/Providers';
import { WhatsAppButton, WhatsAppLink } from '../../../src/renderer/ui/WhatsAppButton';
import { cleanup, render } from '../helpers';

afterEach(cleanup);

const me = { language: 'en' as const, form_of_address: null };

describe('WhatsApp button and link (D460)', () => {
  it('a_button_is_green_with_one_decorative_logo_and_its_words_as_its_name', () => {
    const host = render(
      <Providers me={me}>
        <WhatsAppButton>Send reminder</WhatsAppButton>
      </Providers>,
    );
    const button = host.querySelector('button')!;
    expect(button.classList.contains('btn-whatsapp')).toBe(true);
    expect(button.getAttribute('type')).toBe('button');
    const logos = button.querySelectorAll('img.btn-logo');
    expect(logos).toHaveLength(1);
    expect(logos[0]!.getAttribute('alt')).toBe('');
    expect(button.firstElementChild).toBe(logos[0]);
    expect(button.textContent).toBe('Send reminder');
  });

  it('a_busy_button_is_disabled_and_shows_the_spinner_in_place_of_the_logo', () => {
    const host = render(
      <Providers me={me}>
        <WhatsAppButton busy>Send reminder</WhatsAppButton>
      </Providers>,
    );
    const button = host.querySelector('button')!;
    expect(button.disabled).toBe(true);
    expect(button.querySelector('.spinner')).not.toBeNull();
    expect(button.querySelector('img.btn-logo')).toBeNull();
  });

  it('a_link_keeps_its_href_opens_a_new_tab_and_carries_the_logo', () => {
    const host = render(
      <Providers me={me}>
        <WhatsAppLink href="https://wa.me/972501234567">Contact us</WhatsAppLink>
      </Providers>,
    );
    const link = host.querySelector('a')!;
    expect(link.classList.contains('btn-whatsapp')).toBe(true);
    expect(link.getAttribute('href')).toBe('https://wa.me/972501234567');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.querySelectorAll('img.btn-logo[alt=""]')).toHaveLength(1);
    expect(link.textContent).toBe('Contact us');
  });
});
