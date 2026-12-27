import { sendInBackground } from '../src/background';
import { ending, lastEnding } from '../src/device/ending';
import { HostLink } from '../src/device/link';
import { native } from '../src/device/native';
import { store } from '../src/device/store';
import { vault, type Pairing } from '../src/device/vault';
import { queue } from '../src/queue/queue';
import { backgroundTask, epoch, host, installationId, phoneId, pin } from '../test-support/fakes';

const pairing: Pairing = {
  deviceId: phoneId,
  refreshToken: 'refresh-0',
  pin,
  addresses: ['192.168.0.10:5443'],
  installationId,
  epoch,
};
const lock = { enabled: true, afterSeconds: 0 };

const paired = async (captures: number) => {
  host.paired();
  await store.check();
  await vault.saveLock(lock);
  await store.write('preferences', {});
  for (let index = 0; index < captures; index++) {
    await queue.add({ text: `Synthetic ${index}`, source: 'android' }, pairing);
  }
};

const listen = () => {
  const listener = { starting: jest.fn(), ended: jest.fn() };
  const stop = ending.subscribe(listener);
  return { ...listener, stop };
};

beforeEach(() => {
  ending.setLeaving(false);
  jest.clearAllMocks();
});

const nothingLeft = () => {
  expect([...host.secrets.keys()]).toEqual([]);
  expect(host.cache.size).toBe(0);
  expect(native.deleteDeviceKey).toHaveBeenCalled();
  expect(native.clearReminders).toHaveBeenCalled();
  expect(backgroundTask.unregisterTaskAsync).toHaveBeenCalled();
};

describe('when a pairing ends', () => {
  it.each([
    ['revoked', 'revoked'],
    ['ended', 'ended'],
    ['keep', null],
    ['delete', null],
  ] as const)('remembers why, for an app that was closed, when %s', async (how, remembered) => {
    await paired(1);

    await ending.end(how);

    await expect(lastEnding.read()).resolves.toBe(remembered);
  });

  it.each(['revoked', 'delete'] as const)('removes everything, unsent captures included, when %s', async (how) => {
    await paired(2);
    const listener = listen();

    await ending.end(how);

    nothingLeft();
    expect(listener.starting).toHaveBeenCalled();
    expect(listener.ended).toHaveBeenCalledWith({ how, held: 0, drafts: 0 });
    await store.check();
    expect(await queue.count()).toBe(0);
    listener.stop();
  });

  it.each(['ended', 'keep'] as const)('keeps unsent captures behind the lock when %s', async (how) => {
    await paired(2);
    const listener = listen();

    await ending.end(how);

    // The database key and the lock stay; the sign-in and everything read from the computer go.
    expect([...host.secrets.keys()].sort()).toEqual(['omnethry.lock', 'omnethry.storeKey']);
    expect(host.cache.size).toBe(0);
    expect(native.deleteDeviceKey).toHaveBeenCalled();
    expect(native.clearReminders).toHaveBeenCalled();
    expect(await queue.list()).toMatchObject([{ state: 'held' }, { state: 'held' }]);
    expect(listener.ended).toHaveBeenCalledWith({ how, held: 2, drafts: 0 });

    // Nothing of the computer's is cached again until there is a new pairing.
    await store.write('preferences', {});
    expect(host.cache.size).toBe(0);
    listener.stop();
  });

  it.each(['ended', 'keep'] as const)('keeps nothing when there is nothing unsent and it %s', async (how) => {
    await paired(0);

    await ending.end(how);

    nothingLeft();
  });

  it('takes no notice of the computer while the phone is unpairing itself', async () => {
    await paired(1);
    ending.setLeaving(true);

    await ending.byHost('revoked');

    expect(host.secrets.has('omnethry.pairing')).toBe(true);
    expect(await queue.count()).toBe(1);
  });

  it.each([
    ['device.revoked', 'revoked'],
    ['device.unpaired', 'unpaired'],
    ['device.grant_invalid', 'unpaired'],
  ] as const)('reads %s from the computer as %s', async (code, meaning) => {
    await paired(0);
    host.routes['POST /api/v1/device/token'] = () => [401, { code }];
    const events = { save: jest.fn(), unpaired: jest.fn(), revoked: jest.fn(), askPassword: jest.fn() };

    await new HostLink(native, pairing, events).check();

    expect(events.revoked).toHaveBeenCalledTimes(meaning === 'revoked' ? 1 : 0);
    expect(events.unpaired).toHaveBeenCalledTimes(meaning === 'unpaired' ? 1 : 0);
  });
});

describe('sending in the background', () => {
  const commands = () => host.sent.filter((request) => request.path === '/api/v1/commands');
  beforeEach(() => {
    host.routes['POST /api/v1/commands'] = () => [200, {}];
    host.routes['POST /api/v1/device/status'] = () => [204];
  });

  it('sends what is waiting and reports that nothing is', async () => {
    await paired(2);

    await sendInBackground();

    expect(commands()).toHaveLength(2);
    expect(await queue.count()).toBe(0);
    expect(host.sent.at(-1)).toMatchObject({ path: '/api/v1/device/status', body: { pendingCaptures: 0 } });
  });

  it('asks the computer nothing when nothing is waiting or nothing is paired', async () => {
    await sendInBackground();
    await paired(0);
    await sendInBackground();

    expect(host.sent).toEqual([]);
  });

  it('sends nothing to a computer that is not the paired installation', async () => {
    await paired(1);
    host.routes['GET /api/v1/capabilities'] = () => [200, { installationId: 'other', epoch, addresses: [] }];

    await sendInBackground();

    expect(commands()).toEqual([]);
    expect(await queue.list()).toMatchObject([{ state: 'pending' }]);
  });

  it('holds back what was made before the computer was restored', async () => {
    await paired(1);
    host.routes['GET /api/v1/capabilities'] = () => [200, { installationId, epoch: 'restored', addresses: [] }];

    await sendInBackground();

    expect(commands()).toEqual([]);
    expect(await queue.list()).toMatchObject([{ state: 'review', reason: 'epoch', epoch }]);
    expect(host.cache.size).toBe(0);
  });

  it.each([
    ['device.revoked', 0],
    ['device.unpaired', 1],
  ])('acts on %s without the app open', async (code, kept) => {
    await paired(1);
    host.routes['POST /api/v1/device/token'] = () => [401, { code }];

    await sendInBackground();

    expect(commands()).toEqual([]);
    expect(host.secrets.has('omnethry.pairing')).toBe(false);
    expect(host.secrets.has('omnethry.storeKey')).toBe(kept > 0);
  });
});
