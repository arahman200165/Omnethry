import { configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { host, localAuthentication, native, phoneId, pin } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

const start = async (initialUrl = '/') => {
  await renderRouter('./src/app', { initialUrl });
};
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());

const invitation = `omnethry-pair:1:${btoa(
  JSON.stringify({ a: ['192.168.0.10:5443', 'synthetic-pc.local:5443'], f: pin, c: 'ABCD2345' }),
)}`;

describe('pairing', () => {
  it('shows only the pairing screen until the phone is paired', async () => {
    await start('/more');

    await see('Pair with your computer');
    expect(screen.queryByText('Theme')).toBeNull();
    expect(host.sent).toEqual([]);
  });

  it('shows the fingerprint before sending a typed code, then pairs', async () => {
    await start();
    await see('Pair with your computer');
    await press('Enter it instead');
    await fireEvent.changeText(screen.getByLabelText('Address'), '192.168.0.10');
    await fireEvent.changeText(screen.getByLabelText('Code'), 'abcd-2345');
    await press('Continue');

    await see('9F86 D081 884C 7D65');
    expect(native.probe).toHaveBeenCalledWith('192.168.0.10', 5443);
    expect(host.sent).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Name for this phone'), 'Synthetic phone');
    await press('Trust and pair');

    await see('Nothing is planned yet.');
    const redeem = host.sent.find((request) => request.path === '/api/v1/pairings/redeem')!;
    expect(redeem.body).toEqual({
      code: 'ABCD2345',
      publicKey: 'synthetic-public-key',
      signature: 'synthetic-signature',
      label: 'Synthetic phone',
    });
    expect(host.signed[0]).toBe('omnethry-pair-v1\nABCD2345\nsynthetic-public-key');
    // Pairing was just done by the person holding the phone.
    expect(localAuthentication.authenticateAsync).not.toHaveBeenCalled();
  });

  it('pairs from a scanned code, and refuses any other code', async () => {
    host.scanned = 'https://example.com';
    await start();
    await see('Pair with your computer');
    await press('Scan the code');
    await see('That is not an Omnethry pairing code.');

    host.scanned = invitation;
    await press('Scan the code');
    await see('9F86 D081 884C 7D65');
    await fireEvent.changeText(screen.getByLabelText('Name for this phone'), 'Synthetic phone');
    await press('Trust and pair');

    await see('Nothing is planned yet.');
  });

  it('renews with the stored token, keeping the new one before using it', async () => {
    host.paired();
    await start();
    await see('Host ready');

    const renewal = host.sent.find((request) => request.path === '/api/v1/device/token')!;
    expect(renewal.body).toEqual({ deviceId: phoneId, refreshToken: 'refresh-0', signature: 'synthetic-signature' });
    expect(host.signed).toContain(`omnethry-renew-v1\n${phoneId}\nrefresh-0`);
    expect(JSON.parse(host.secrets.get('omnethry.pairing')!)).toMatchObject({ refreshToken: 'refresh-1' });
    const capabilities = host.sent.find((request) => request.path === '/api/v1/capabilities')!;
    expect(capabilities.headers.authorization).toBe('Bearer access-1');
  });

  it('forgets everything once the computer has unpaired it', async () => {
    host.paired();
    host.cache.set('preferences', '{}');
    host.routes['POST /api/v1/device/token'] = () => [401, { code: 'device.revoked' }];
    await start();

    await see(/was unpaired from your computer/);
    expect(host.secrets.size).toBe(0);
    expect(host.cache.size).toBe(0);
    expect(native.deleteDeviceKey).toHaveBeenCalled();
  });

  it('starts locked and shows the content once the phone unlocks', async () => {
    host.paired();
    host.unlocks = false;
    await start();
    await see('Locked');

    host.unlocks = true;
    await press('Unlock');

    await waitFor(() => expect(screen.queryByText('Locked')).toBeNull());
  });

  it('asks for the password, then sends the same change again', async () => {
    host.paired();
    let confirmed = false;
    host.routes['GET /api/v1/devices'] = () => [
      200,
      [{ id: 'other', label: 'Old tablet', pairedAt: '2026-01-01T00:00:00Z', lastContactAt: '2026-01-02T00:00:00Z' }],
    ];
    host.routes['GET /api/v1/sessions'] = () => [200, []];
    host.routes['POST /api/v1/auth/confirm'] = (request) => {
      if (request.body.password !== 'synthetic passphrase 1') {
        return [400, { code: 'request.invalid_fields', errors: { password: ['password.incorrect'] } }];
      }
      confirmed = true;
      return [204];
    };
    host.routes['POST /api/v1/commands'] = () => (confirmed ? [200, {}] : [403, { code: 'auth.password_required' }]);
    await start('/more/security');
    await see('Old tablet');

    await press('Unpair Old tablet');
    await see('Confirm it is you');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'wrong');
    await press('Continue');
    await see('That password is not correct.');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'synthetic passphrase 1');
    await press('Continue');

    await waitFor(() => expect(screen.queryByText('Confirm it is you')).toBeNull());
    await waitFor(() => {
      const commands = host.sent.filter((request) => request.path === '/api/v1/commands');
      expect(commands).toHaveLength(2);
      expect(commands[1].body).toEqual(commands[0].body);
      expect(commands[0].body).toMatchObject({ type: 'device.revoke', subjectId: 'other' });
    });
  });

  it('keeps phones when signing out everywhere, unless asked to unpair them', async () => {
    host.paired();
    host.routes['GET /api/v1/devices'] = () => [200, []];
    host.routes['GET /api/v1/sessions'] = () => [200, []];
    host.routes['POST /api/v1/commands'] = () => [200, {}];
    await start('/more/security');
    await see('Signed-in sessions');
    const sent = () =>
      host.sent.filter((request) => request.path === '/api/v1/commands').map((request) => request.body.payload);

    await press('Sign out everywhere');
    await waitFor(() => expect(sent()).toEqual([{ unpairDevices: false }]));

    await fireEvent.press(screen.getByRole('checkbox', { name: 'Also unpair phones and tablets' }));
    await press('Sign out everywhere');
    await waitFor(() => expect(sent()).toEqual([{ unpairDevices: false }, { unpairDevices: true }]));
  });

  it('unpairs itself, or lets go alone when the computer cannot be told', async () => {
    host.paired();
    host.screenLock = false;
    await start('/more/connection');
    await see('Host ready');

    await press('Unpair this phone');
    host.failure = 'unreachable';
    await press('Unpair this phone');
    await see(/could not be told/);
    await press('Unpair without telling it');

    await see('Pair with your computer');
    expect(screen.queryByText(/no longer paired/)).toBeNull();
    expect(host.secrets.size).toBe(0);
  });

  it('does not say the computer unpaired it when the owner did so here', async () => {
    host.paired();
    host.screenLock = false;
    host.routes['POST /api/v1/commands'] = () => {
      // The host forgets the phone and says so before its reply arrives.
      host.routes['GET /api/v1/capabilities'] = () => [401];
      host.routes['POST /api/v1/device/token'] = () => [401, { code: 'device.unpaired' }];
      host.announce('devices');
      return [200, {}];
    };
    await start('/more/connection');
    await see('Host ready');
    await waitFor(() => expect(host.stream).not.toBe(''));

    await press('Unpair this phone');
    await press('Unpair this phone');

    await see('Pair with your computer');
    expect(screen.queryByText(/no longer paired/)).toBeNull();
    expect(host.secrets.size).toBe(0);
  });

  it('shows the last preferences read only while the computer is away', async () => {
    host.paired();
    const view = {
      revision: 3,
      values: {
        language: 'en',
        region: 'en-GB',
        timeZone: 'UTC',
        weekStart: 'monday',
        currency: 'GBP',
        theme: 'dark',
      },
    };
    const options = { languages: ['en'], timeZones: ['UTC'], currencies: ['GBP'] };
    host.cache.set('preferences.screen', JSON.stringify({ view, options, savedAt: '2026-01-01T00:00:00Z' }));
    host.failure = 'unreachable';
    await start('/more/preferences');

    await see(/Offline\. Showing what was last loaded/);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
