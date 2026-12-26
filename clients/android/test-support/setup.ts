/* eslint-disable @typescript-eslint/no-require-imports */
import { host } from './fakes';

// Each factory requires lazily, which is what Jest allows inside a mock.
jest.mock('../src/device/native', () => ({ native: require('./fakes').native }));
jest.mock('expo-secure-store', () => require('./fakes').secureStore);
jest.mock('expo-local-authentication', () => require('./fakes').localAuthentication);
jest.mock('expo-sqlite', () => require('./fakes').sqlite);
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(() => host.reset());
