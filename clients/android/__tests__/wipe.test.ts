import { HostLink } from '../src/device/link';
import { native } from '../src/device/native';
import { store } from '../src/device/store';
import type { Pairing } from '../src/device/vault';
import { epoch, host, installationId, phoneId, pin } from '../test-support/fakes';

const pairing: Pairing = {
  deviceId: phoneId,
  refreshToken: 'refresh-0',
  pin,
  addresses: ['192.168.0.10:5443'],
  installationId,
  epoch,
};

describe('after a pairing is wiped', () => {
  it('keeps nothing that a request still on its way brings back', async () => {
    const save = jest.fn(async () => undefined);
    const link = new HostLink(native, pairing, { save, unpaired: jest.fn(), askPassword: async () => false });

    const check = link.check();
    link.close();
    await check;

    expect(save).not.toHaveBeenCalled();
  });

  it('accepts no more cached data until it is opened for a new pairing', async () => {
    await store.check();
    await store.destroy();

    await store.write('preferences', { revision: 1 });
    expect(host.cache.size).toBe(0);
    expect(host.secrets.has('omnethry.storeKey')).toBe(false);

    await store.check();
    await store.write('preferences', { revision: 1 });
    expect(host.cache.size).toBe(1);
  });
});
