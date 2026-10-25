import { unstable_settings } from '../../src/app/(tabs)/appointments/_layout';

// Found on the Android walkthrough: opening an appointment from Home or the inbox built the Appointments stack with the
// detail alone, so the tab kept showing that detail with no way back to the list. The list must always sit beneath.
it('the appointments stack always has the list as its first screen', () => {
  expect(unstable_settings.anchor).toBe('index');
});
