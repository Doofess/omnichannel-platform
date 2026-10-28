import { describe, expect, it } from 'vitest';
import { isWhatsAppChatUrl } from '../../src/main/links';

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
    ];
    for (const url of bad) expect(isWhatsAppChatUrl(url), url).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isWhatsAppChatUrl(undefined as never)).toBe(false);
    expect(isWhatsAppChatUrl(42 as never)).toBe(false);
  });
});
