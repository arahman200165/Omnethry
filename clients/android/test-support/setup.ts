/* eslint-disable @typescript-eslint/no-require-imports */
import { store } from '../src/device/store';
import { noteSessions } from '../src/notes/sessions';
import { host } from './fakes';

// Each factory requires lazily, which is what Jest allows inside a mock.
jest.mock('../src/device/native', () => ({ native: require('./fakes').native }));
jest.mock('expo-secure-store', () => require('./fakes').secureStore);
jest.mock('expo-local-authentication', () => require('./fakes').localAuthentication);
jest.mock('expo-sqlite', () => require('./fakes').sqlite);
jest.mock('expo-clipboard', () => require('./fakes').clipboard);
// The phone's JavaScript engine has no plural rules, and Node has, so a plural message is refused here.
jest.mock('../src/i18n', () => {
  const catalog = require('../../../packages/design/src/locales/en.json') as Record<string, string>;
  const { t } = jest.requireActual<typeof import('../src/i18n')>('../src/i18n');
  return {
    t: (...[key, values]: Parameters<typeof t>) => {
      if (/, *plural,/.test(catalog[key])) throw new Error(`The phone cannot word a plural: ${key}`);
      return t(key, values);
    },
  };
});
jest.mock('expo-background-task', () => require('./fakes').backgroundTask);
jest.mock('expo-task-manager', () => require('./fakes').taskManager);
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  // A new phone each time: no database, and nothing holding the last one open.
  noteSessions.clear();
  await store.destroy();
  host.reset();
});
