import { configure, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

configure({ asyncUtilTimeout: 5_000 });

const respond = (status: number, body: unknown) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('Android shell', () => {
  // The API client keeps the fetch it was built with, so tests change what that one function answers.
  let answer: () => Promise<Response>;

  beforeEach(() => {
    answer = respond(200, { status: 'ok' });
    globalThis.fetch = jest.fn(() => answer());
  });

  it('opens on Today with the four tabs and the host status', async () => {
    await renderRouter('./src/app');

    for (const label of ['Today', 'Inbox', 'Library', 'More']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Nothing is planned yet.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Host ready')).toBeTruthy());
  });

  it.each([
    ['Host cannot reach its database', respond(503, { status: 'unavailable' })],
    ['Host unreachable', () => Promise.reject(new TypeError('offline'))],
  ])('reports "%s" with a retry that recovers', async (message, failing) => {
    answer = failing;
    await renderRouter('./src/app');
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());

    answer = respond(200, { status: 'ok' });
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.getByText('Host ready')).toBeTruthy());
  });

  it('lets the theme be chosen under More, beside Review and System', async () => {
    await renderRouter('./src/app', { initialUrl: '/more' });

    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(screen.getByText('Review')).toBeTruthy();
    expect(screen.getByText('System')).toBeTruthy();
  });
});
