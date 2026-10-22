const mockReload = jest.fn(async (_reason?: string) => {});
jest.mock('expo', () => ({ reloadAppAsync: (reason?: string) => mockReload(reason) }));

/** A fresh module registry stands in for the JS bundle starting again: memory is gone, AsyncStorage is not. */
function load() {
  jest.resetModules();
  const mod = require('@react-native-async-storage/async-storage');
  const AsyncStorage = mod.default ?? mod;
  const { reloadApp } = require('../src/i18n/reload') as typeof import('../src/i18n/reload');
  return { AsyncStorage, reloadApp };
}

beforeEach(() => {
  mockReload.mockClear();
  mockReload.mockImplementation(async () => {});
});

it('two callers asking after one language change restart once', async () => {
  const { reloadApp } = load();
  await reloadApp('en');
  await reloadApp('en');
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('records the attempt so the restarted bundle does not restart again for the same language', async () => {
  const first = load();
  await first.AsyncStorage.clear();
  await first.reloadApp('en');
  const record = await first.AsyncStorage.getItem('direction-reload');
  expect(JSON.parse(record)).toMatchObject({ lang: 'en' });

  mockReload.mockClear();
  const second = load();
  // The registry reset also gave the mock a fresh store; carry the device's storage across the restart.
  await second.AsyncStorage.setItem('direction-reload', record);
  await second.reloadApp('en');
  expect(mockReload).not.toHaveBeenCalled();
});

it('restarts for a different language even right after an attempt', async () => {
  const { AsyncStorage, reloadApp } = load();
  await AsyncStorage.setItem('direction-reload', JSON.stringify({ lang: 'en', at: Date.now() }));
  await reloadApp('he');
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('restarts again for the same language once the window has passed', async () => {
  const { AsyncStorage, reloadApp } = load();
  await AsyncStorage.setItem('direction-reload', JSON.stringify({ lang: 'en', at: Date.now() - 31_000 }));
  await reloadApp('en');
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('a restart that fails can be asked for again', async () => {
  const { AsyncStorage, reloadApp } = load();
  await AsyncStorage.clear();
  mockReload.mockRejectedValueOnce(new Error('no'));
  await expect(reloadApp('en')).rejects.toThrow('no');
  await reloadApp('en');
  expect(mockReload).toHaveBeenCalledTimes(2);
});

it('an unreadable or malformed record does not block the restart', async () => {
  const { AsyncStorage, reloadApp } = load();
  await AsyncStorage.setItem('direction-reload', 'not json');
  await reloadApp('he');
  expect(mockReload).toHaveBeenCalledTimes(1);
});
