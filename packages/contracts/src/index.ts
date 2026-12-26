import createClient, { type ClientOptions } from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };
export type HealthStatus = components['schemas']['HealthStatus'];

export const createApiClient = (options?: ClientOptions) => createClient<paths>(options);
export type ApiClient = ReturnType<typeof createApiClient>;

/** What a client can say about its host. `unreachable` is the client's own observation. */
export type HostState = 'ready' | 'unavailable' | 'unreachable';

export async function checkHost(client: ApiClient, signal?: AbortSignal): Promise<HostState> {
  try {
    const { data, response } = await client.GET('/health/ready', { signal });
    if (data?.status === 'ok') return 'ready';
    return response.status === 503 ? 'unavailable' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}
