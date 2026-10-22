module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx}'],
  moduleNameMapper: {
    // The shared packages are ESM source with explicit `.js` specifiers that point at `.ts` files.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
