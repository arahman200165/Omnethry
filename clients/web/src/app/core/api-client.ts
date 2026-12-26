import { InjectionToken } from '@angular/core';
import { ApiClient, createApiClient } from '@omnethry/contracts';

const reads = ['GET', 'HEAD', 'OPTIONS'];

/**
 * The host refuses a change that does not carry its antiforgery token. A fresh one is fetched each
 * time: changes are rare, and a token is only good for the identity it was issued to.
 */
export function withAntiforgery(send: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    if (reads.includes(request.method)) return send(request);

    const issued = await send(new Request(new URL('/api/v1/auth/antiforgery', request.url)));
    if (!issued.ok) return issued;

    const { token } = (await issued.json()) as { token: string };
    request.headers.set('X-Omnethry-Antiforgery', token);
    return send(request);
  };
}

/** Same origin as the page, so no base address is configured. */
export const API_CLIENT = new InjectionToken<ApiClient>('API_CLIENT', {
  providedIn: 'root',
  factory: () => createApiClient({ fetch: withAntiforgery((request) => fetch(request)) }),
});
