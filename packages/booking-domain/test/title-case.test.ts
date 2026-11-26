import { describe, it, expect } from 'vitest';
import { titleCase } from '../src/index.js';

describe('titleCase (S13, D521)', () => {
  const kept = [
    'Sign In',
    'Sign In with a Phone Number',
    'Sign Out of This Branch on All Devices',
    'Hand Off to Another Trainer',
    'Session Handed Over to You',
    'Tour Taken from You',
    'Quick Sign-In',
    'Confirm the Hand-Off',
    'WhatsApp Verification',
    'Enter Your PIN',
    'Membership Expiry of {name}',
    "Edit {name}'s Details",
    'Calendar Colour for {name} and {partner}',
    'Remove from the Price List',
    'Time {n}',
    'More Details (Optional)',
    'Members',
  ];
  it.each(kept)('keeps "%s"', (text) => {
    expect(titleCase(text)).toBe(text);
  });

  it.each([
    ['Book an appointment', 'Book an Appointment'],
    ['Verify At Reception', 'Verify at Reception'],
    ['whatsApp reminder', 'WhatsApp Reminder'],
    ['Link as a couple', 'Link as a Couple'],
    ['sign in', 'Sign In'],
    ['turn off the lights', 'Turn Off the Lights'],
    ['more details (optional)', 'More Details (Optional)'],
    ['', ''],
  ])('"%s" becomes "%s"', (from, to) => {
    expect(titleCase(from)).toBe(to);
  });

  it('a small word is lowercase in the middle and capital at either end', () => {
    expect(titleCase('The end of The line Of')).toBe('The End of the Line Of');
  });

  it('a placeholder at the end counts as the last word, so the word before it stays small', () => {
    expect(titleCase('New Phone Number For {name}')).toBe('New Phone Number for {name}');
  });
});
