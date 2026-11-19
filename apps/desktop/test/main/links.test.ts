import { whatsappUrl } from '@omni/booking-domain/profile';
import { googleMapsCheckHref } from '@omni/client-core';
import { describe, expect, it, vi } from 'vitest';
import { externalTarget, isExternalHref, openExternalSafely, isWhatsAppChatUrl, whatsAppChatHref } from '../../src/main/links';

describe('isWhatsAppChatUrl', () => {
  it('accepts a wa.me chat link, with or without a text parameter', () => {
    expect(isWhatsAppChatUrl('https://wa.me/972501234567')).toBe(true);
    expect(isWhatsAppChatUrl('https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D')).toBe(true);
    expect(isWhatsAppChatUrl('https://wa.me/972501')).toBe(true); // 6 digits
    expect(isWhatsAppChatUrl('https://wa.me/' + '1'.repeat(15))).toBe(true);
  });

  it('rejects everything else', () => {
    const bad = [
      'http://wa.me/1',
      'http://wa.me/972501234567',
      'https://wa.me.evil.com/972501234567',
      'https://evil.com/wa.me/972501234567',
      'https://wa.me/abc',
      'https://wa.me/1',
      'https://wa.me/972?text=a#x',
      'https://wa.me/972501234567#x',
      'https://wa.me/972501234567?text=a#',
      'https://user@wa.me/972501234567',
      'https://user:pw@wa.me/972501234567',
      'https://wa.me:444/972501234567',
      'javascript:alert(1)',
      'file:///C:/x',
      'https://wa.me/' + '1'.repeat(16),
      'https://wa.me/972501234567/extra',
      'https://wa.me/972501234567?text=a&text=b',
      'https://wa.me/972501234567?other=a',
      'https://wa.me/972501234567?text=a&other=b',
      'https://wa.me/972501234567?',
      'https://wa.me/+972501234567',
      'https://wa.me/972501234567?text=' + 'a'.repeat(4096),
      'not a url',
      '',
      ' https://wa.me/972501234567', // leading space: new URL() trims it, so the raw text is refused
      'https://wa.me/972501234567\n',
      'https://wa.me/97250\t1234567',
      'https://wa.me/972501234567?text=a b',
      'https:\\\\wa.me\\972501234567',
    ];
    for (const url of bad) expect(isWhatsAppChatUrl(url), url).toBe(false);
  });

  it('hands back the parsed, re-serialised address for the browser, never the raw text', () => {
    expect(whatsAppChatHref('https://wa.me/972501234567')).toBe('https://wa.me/972501234567');
    expect(whatsAppChatHref('https://wa.me/972501234567?text=שלום')).toBe('https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D');
    expect(whatsAppChatHref('https://evil.com/972501234567')).toBeNull();
    expect(whatsAppChatHref(' https://wa.me/972501234567')).toBeNull();
  });

  it('rejects non-strings', () => {
    expect(isWhatsAppChatUrl(undefined as never)).toBe(false);
    expect(isWhatsAppChatUrl(42 as never)).toBe(false);
  });
});

describe('isExternalHref', () => {
  it('accepts the Google Maps check link', () => {
    const href = googleMapsCheckHref(32.0717, 34.7865);
    expect(isExternalHref(href)).toBe(href);
  });

  it('accepts the Google place link by CID and refuses a look-alike host', () => {
    expect(isExternalHref('https://maps.google.com/?cid=12055265098142397743')).toBe('https://maps.google.com/?cid=12055265098142397743');
    expect(isExternalHref('https://maps.google.com.evil/?cid=12055265098142397743')).toBeNull();
  });

  it('accepts a social profile, the map apps and the OpenStreetMap copyright page', () => {
    expect(isExternalHref('https://instagram.com/dana')).toBe('https://instagram.com/dana');
    expect(isExternalHref('https://www.instagram.com/dana')).toBe('https://www.instagram.com/dana');
    expect(isExternalHref('https://waze.com/ul?ll=32.07,34.78&navigate=yes')).toBe('https://waze.com/ul?ll=32.07,34.78&navigate=yes');
    expect(isExternalHref('https://www.google.com/maps/search/?api=1&query=32.07,34.78')).not.toBeNull();
    expect(isExternalHref('https://maps.apple.com/?ll=32.07,34.78&q=x')).not.toBeNull();
    expect(isExternalHref('https://www.openstreetmap.org/copyright')).toBe('https://www.openstreetmap.org/copyright');
  });

  it('accepts exactly the two legal pages and refuses their look-alikes', () => {
    expect(isExternalHref('https://bookandry.com/terms')).toBe('https://bookandry.com/terms');
    expect(isExternalHref('https://bookandry.com/privacy')).toBe('https://bookandry.com/privacy');
    expect(externalTarget('https://bookandry.com/terms')).toBe('https://bookandry.com/terms');
    const bad = [
      'https://bookandry.com.evil.example/terms',
      'http://bookandry.com/terms',
      'https://bookandry.com/terms/x',
      'https://bookandry.com/terms/',
      'https://bookandry.com/privacy?x=1',
      'https://bookandry.com/privacy#x',
      'https://bookandry.com/privacy?',
      'https://bookandry.com/',
      'https://www.bookandry.com/terms',
      'https://bookandry.com:444/terms',
      'https://user@bookandry.com/terms',
    ];
    for (const url of bad) expect(isExternalHref(url), url).toBeNull();
  });

  it('refuses everything else', () => {
    const bad = [
      'javascript:alert(1)',
      'http://instagram.com/x',
      'https://instagram.com.evil/x',
      'file:///C:/x',
      'tel:+972501234567',
      'https://evil.com/?https://instagram.com/x',
      'https://user:pw@www.google.com/maps',
      'https://www.google.com:444/maps',
      'https://google.com/maps',
      'https://www.openstreetmap.org/',
      'https://www.openstreetmap.org/copyright/x',
      'https://waze.com.evil.com/ul',
      ' https://waze.com/ul',
      '',
      'x'.repeat(5000),
    ];
    for (const url of bad) expect(isExternalHref(url), url).toBeNull();
  });

  it('hands the browser the parsed address, not the raw text', () => {
    expect(isExternalHref('HTTPS://WAZE.COM/ul?ll=1,2')).toBe('https://waze.com/ul?ll=1,2');
  });
});

describe('externalTarget (what the window open handler opens)', () => {
  it('opens a wa.me chat, including the link the API builds for a branch number', () => {
    expect(externalTarget(whatsappUrl('+972501234567'))).toBe('https://wa.me/972501234567');
    expect(externalTarget(whatsappUrl('+97235550101'))).toBe('https://wa.me/97235550101');
    expect(externalTarget('https://wa.me/972501234567?text=hi')).toBe('https://wa.me/972501234567?text=hi');
  });

  it('a Waze link from the renderer opens in the browser with the parsed href', () => {
    expect(externalTarget('HTTPS://WAZE.COM/ul?ll=32.07,34.78&navigate=yes')).toBe('https://waze.com/ul?ll=32.07,34.78&navigate=yes');
  });

  it('an instagram profile opens', () => {
    expect(externalTarget('https://www.instagram.com/dana')).toBe('https://www.instagram.com/dana');
  });

  it('https://instagram.com.evil/x and javascript: are not opened', () => {
    expect(externalTarget('https://instagram.com.evil/x')).toBeNull();
    expect(externalTarget('javascript:alert(1)')).toBeNull();
    expect(externalTarget('tel:+972501234567')).toBeNull();
    expect(externalTarget('https://example.com/chat')).toBeNull();
    expect(externalTarget('https://wa.me/972501234567/extra')).toBeNull();
  });
});

describe('openExternalSafely', () => {
  it('opens through the given opener and says so', async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    await expect(openExternalSafely('https://wa.me/972501234567', open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('https://wa.me/972501234567');
  });

  it('swallows a rejection (no browser can take the address) and says it did not open', async () => {
    const open = vi.fn().mockRejectedValue(new Error('Failed to open'));
    await expect(openExternalSafely('https://wa.me/972501234567', open)).resolves.toBe(false);
  });

  it('swallows a synchronous throw too', async () => {
    const open = vi.fn(() => {
      throw new Error('boom');
    });
    await expect(openExternalSafely('https://wa.me/972501234567', open)).resolves.toBe(false);
  });
});
