import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiClient, createApiClient } from '@omnethry/contracts';
import { App } from './app';
import { appConfig } from './app.config';
import { API_CLIENT } from './core/api-client';

function clientAnswering(respond: () => Promise<Response>): ApiClient {
  return createApiClient({ baseUrl: 'http://host.test', fetch: respond });
}

const json = (status: number, body: unknown) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

async function start(respond: () => Promise<Response>, path = '/today') {
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: API_CLIENT, useValue: clientAnswering(respond) }],
  });
  const fixture = TestBed.createComponent(App);
  await TestBed.inject(Router).navigateByUrl(path);
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  const text = (selector: string) => [...element.querySelectorAll(selector)].map((n) => n.textContent.trim());
  return { fixture, element, text };
}

describe('App shell', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('offers the four destinations and marks the current one', async () => {
    const { element, text } = await start(json(200, { status: 'ok' }), '/inbox');

    expect(text('nav a')).toEqual(['Today', 'Inbox', 'Library', 'More']);
    expect(element.querySelector('nav a[aria-current="page"]')?.textContent.trim()).toBe('Inbox');
    expect(text('h1')).toEqual(['Inbox']);
    expect(document.title).toBe('Inbox · Omnethry');
  });

  it.each([
    ['Host ready', json(200, { status: 'ok' }), false],
    ['Host cannot reach its database', json(503, { status: 'unavailable' }), true],
    ['Host unreachable', () => Promise.reject(new TypeError('offline')), true],
    ['Host unreachable', json(502, {}), true],
  ])('reports "%s" and offers retry only on failure', async (message, respond, canRetry) => {
    const { fixture, element, text } = await start(respond);

    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(text('[role="status"]')).toEqual([message]);
    });
    expect(element.querySelector('app-host-indicator button') !== null).toBe(canRetry);
  });

  it('keeps the chosen theme', async () => {
    const { element } = await start(json(200, { status: 'ok' }), '/more');

    element.querySelector<HTMLInputElement>('input[value="light"]')!.click();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('omnethry.theme')).toBe('light');
  });

  it('shows a not-found view for unknown addresses', async () => {
    const { text } = await start(json(200, { status: 'ok' }), '/nowhere');

    expect(text('h1')).toEqual(['Page not found']);
  });
});
