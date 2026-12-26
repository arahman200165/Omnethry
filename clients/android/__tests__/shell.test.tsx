import { configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { host } from '../test-support/fakes';

configure({ asyncUtilTimeout: 5_000 });

describe('Android shell', () => {
  beforeEach(() => host.paired());

  const open = async (options?: { initialUrl: string }) => {
    await renderRouter('./src/app', options);
  };

  it('opens on Today with the four tabs and the host status', async () => {
    await open();
    await waitFor(() => expect(screen.getByText('Nothing is planned yet.')).toBeTruthy());

    for (const label of ['Today', 'Inbox', 'Library', 'More']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    await waitFor(() => expect(screen.getByText('Host ready')).toBeTruthy());
  });

  it.each([
    ['Host cannot reach its database', () => (host.routes['GET /api/v1/capabilities'] = () => [503, {}])],
    ['Host unreachable', () => (host.failure = 'unreachable')],
    ['Different computer', () => (host.failure = 'certificate_mismatch')],
  ])('reports "%s" with a retry that recovers', async (message, fail) => {
    const working = host.routes['GET /api/v1/capabilities'];
    fail();
    await open();
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());

    host.failure = null;
    host.routes['GET /api/v1/capabilities'] = working;
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.getByText('Host ready')).toBeTruthy());
  });

  it('lets the theme be chosen under More, beside the other views', async () => {
    await open({ initialUrl: '/more' });
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Light' })).toBeTruthy());

    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    for (const view of ['Connection', 'Devices and sessions', 'Preferences', 'Review', 'System']) {
      expect(screen.getByText(view)).toBeTruthy();
    }
  });
});
