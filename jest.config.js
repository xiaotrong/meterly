module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src/__tests__'],
  transform: { '^.+\\.[tj]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
  moduleFileExtensions: ['ts','tsx','js','jsx','json'],
  moduleNameMapper: { '^expo-crypto$': '<rootDir>/src/__tests__/mocks/expo-crypto.ts' },
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/__tests__/mocks/'],
};
