import { I18nManager } from 'react-native';
import { applyDirection, directionLang } from '../src/i18n/LocaleProvider';

afterEach(() => jest.restoreAllMocks());

it('forces RTL for Hebrew and reports that a reload is needed', () => {
  const allow = jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => {});
  const force = jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => {});
  Object.defineProperty(I18nManager, 'isRTL', { value: false, configurable: true });
  expect(applyDirection('he')).toBe(true);
  expect(allow).toHaveBeenCalledWith(true);
  expect(force).toHaveBeenCalledWith(true);
});

it('needs no reload when the direction already matches', () => {
  jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => {});
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => {});
  Object.defineProperty(I18nManager, 'isRTL', { value: true, configurable: true });
  expect(applyDirection('he')).toBe(false);
  expect(applyDirection('en')).toBe(true);
});

it('takes the direction from the account language once known, and from the device only when signed out', () => {
  expect(directionLang({ ready: false, signedIn: false }, 'he')).toBeNull();
  expect(directionLang({ ready: true, signedIn: false }, 'he')).toBe('he');
  // Signed in but the account is still loading: wait rather than flip to the device language and back.
  expect(directionLang({ ready: true, signedIn: true }, 'he')).toBeNull();
  expect(directionLang({ ready: true, signedIn: true, language: 'en' }, 'he')).toBe('en');
});
