import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiClient, createApiClient } from '@omnethry/contracts';
import { App } from './app';
import { appConfig } from './app.config';
import { API_CLIENT, withAntiforgery } from './core/api-client';

type Handler = (request: Request) => Promise<Response>;

const json =
  (status: number, body?: unknown): Handler =>
  () =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

const signedIn = {
  status: 'active',
  passwordResetRequired: false,
  setupStep: 'complete',
  userName: 'synthetic-owner',
  sessionId: '0192f000-0000-7000-8000-000000000001',
  epoch: '9d331db4-2627-41c1-b1a6-f342e20045f9',
  recoveryCodesRemaining: 10,
};

const preferences = {
  revision: 2,
  values: {
    language: 'en',
    region: 'en-GB',
    timeZone: 'UTC',
    weekStart: 'monday',
    currency: 'GBP',
    theme: 'dark',
  },
};

/** Answers by path; anything not named is a signed-in, healthy host. */
function host(overrides: Record<string, Handler> = {}): { client: ApiClient; sent: string[] } {
  const handlers: Record<string, Handler> = {
    '/health/ready': json(200, { status: 'ok' }),
    '/api/v1/auth/session': json(200, signedIn),
    '/api/v1/auth/antiforgery': json(200, { token: 'token' }),
    '/api/v1/preferences': json(200, preferences),
    ...overrides,
  };
  const sent: string[] = [];
  const answer: Handler = (request) => {
    const path = new URL(request.url).pathname;
    sent.push(`${request.method} ${path}`);
    return (handlers[path] ?? json(404, { code: 'resource.not_found' }))(request);
  };
  return { client: createApiClient({ baseUrl: 'http://host.test', fetch: withAntiforgery(answer) }), sent };
}

async function start(overrides: Record<string, Handler> = {}, path = '/today') {
  const { client, sent } = host(overrides);
  TestBed.configureTestingModule({ providers: [...appConfig.providers, { provide: API_CLIENT, useValue: client }] });
  const fixture = TestBed.createComponent(App);
  await TestBed.inject(Router).navigateByUrl(path);
  const element = fixture.nativeElement as HTMLElement;
  const text = (selector: string) => [...element.querySelectorAll(selector)].map((n) => n.textContent.trim());
  const settled = (assertion: () => void) =>
    vi.waitFor(async () => {
      await fixture.whenStable();
      assertion();
    });
  await settled(() => expect(text('h1')).not.toEqual([]));
  return { element, text, sent, settled };
}

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('offers the four destinations and marks the current one', async () => {
    const { element, text, settled } = await start({}, '/inbox');

    await settled(() => expect(document.title).toBe('Inbox · Omnethry'));
    expect(text('nav a')).toEqual(['Today', 'Inbox', 'Library', 'More']);
    expect(element.querySelector('nav a[aria-current="page"]')?.textContent.trim()).toBe('Inbox');
    expect(text('h1')).toEqual(['Inbox']);
  });

  it.each([
    ['Host ready', json(200, { status: 'ok' }), false],
    ['Host cannot reach its database', json(503, { status: 'unavailable' }), true],
    ['Host unreachable', () => Promise.reject(new TypeError('offline')), true],
    ['Host unreachable', json(502, {}), true],
  ])('reports "%s" and offers retry only on failure', async (message, respond, canRetry) => {
    const { element, text, settled } = await start({ '/health/ready': respond });

    await settled(() => expect(text('app-host-indicator [role="status"]')).toEqual([message]));
    expect(element.querySelector('app-host-indicator button') !== null).toBe(canRetry);
  });

  it.each([
    [{ status: 'unclaimed' }, 'Claim this host'],
    [{ status: 'signedOut' }, 'Sign in'],
    [{ status: 'signedOut', passwordResetRequired: true }, 'Reset your password'],
    [{ status: 'locked', userName: 'synthetic-owner' }, 'Locked'],
    [{ ...signedIn, setupStep: 'recoveryCodes' }, 'Save your recovery codes'],
  ])('shows no private view for %o', async (report, title) => {
    const { element, text } = await start(
      { '/api/v1/auth/session': json(200, { passwordResetRequired: false, ...report }) },
      '/more/security',
    );

    expect(text('h1')).toEqual([title]);
    expect(element.querySelector('nav')).toBeNull();
  });

  it('says so when the host cannot be reached at all', async () => {
    const { element } = await start({
      '/api/v1/auth/session': () => Promise.reject(new TypeError('offline')),
    });

    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Cannot reach the host');
  });

  it('hides the content as soon as it locks, even if the host cannot be told', async () => {
    const { element, text, settled } = await start({
      '/api/v1/commands': () => Promise.reject(new TypeError('offline')),
    });

    element.querySelector<HTMLButtonElement>('header button')!.click();

    await settled(() => expect(text('h1')).toEqual(['Locked']));
    expect(element.querySelector('nav')).toBeNull();
    expect(localStorage.getItem('omnethry.locked')).not.toBeNull();
  });

  it('sends a change with the antiforgery token and the host epoch', async () => {
    let lock: Request | undefined;
    const { element, sent, settled } = await start({
      '/api/v1/commands': (request) => {
        lock = request.clone();
        return json(200, {})(request);
      },
    });

    element.querySelector<HTMLButtonElement>('header button')!.click();

    await settled(() => expect(lock).toBeDefined());
    expect(lock!.headers.get('X-Omnethry-Antiforgery')).toBe('token');
    expect(await lock!.json()).toMatchObject({ type: 'session.lock', epoch: signedIn.epoch });
    expect(sent.indexOf('GET /api/v1/auth/antiforgery')).toBeLessThan(sent.indexOf('POST /api/v1/commands'));
  });

  it("follows the owner's default theme until this device chooses", async () => {
    const { element, settled } = await start({}, '/more');
    await settled(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'));

    element.querySelector<HTMLInputElement>('input[value="light"]')!.click();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('omnethry.theme')).toBe('light');
  });

  it('shows a not-found view for unknown addresses', async () => {
    const { text, settled } = await start({}, '/nowhere');

    await settled(() => expect(text('h1')).toEqual(['Page not found']));
  });
});
