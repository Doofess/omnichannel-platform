module.exports = {
  preset: 'jest-expo',
  // Keeps the crawl out of the generated native projects (`android/` holds over a gigabyte after a local build).
  roots: ['<rootDir>/src', '<rootDir>/test'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx}'],
  // Reanimated 4 and Worklets ship JS fallbacks for the native modules; this resolver picks them under Jest.
  resolver: require.resolve('react-native-reanimated/jest/resolver'),
  moduleNameMapper: {
    // The shared packages are ESM source with explicit `.js` specifiers that point at `.ts` files.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
