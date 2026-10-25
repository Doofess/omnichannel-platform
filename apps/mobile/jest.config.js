module.exports = {
  preset: 'jest-expo',
  // Keeps the crawl out of the generated native projects (`android/` holds over a gigabyte after a local build).
  roots: ['<rootDir>/src', '<rootDir>/test'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx}'],
  // Reanimated 4 and Worklets ship JS fallbacks for the native modules; this resolver picks them under Jest.
  resolver: require.resolve('react-native-reanimated/jest/resolver'),
  // temporal-polyfill and temporal-utils ship ES modules only, so Babel must transform it (jest-expo's default list plus that name).
  transformIgnorePatterns: [
    '/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|temporal-polyfill|temporal-utils))',
    '/node_modules/react-native-reanimated/plugin/',
    '/node_modules/@react-native/babel-preset/',
  ],
  moduleNameMapper: {
    // The shared packages are ESM source with explicit `.js` specifiers that point at `.ts` files.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
