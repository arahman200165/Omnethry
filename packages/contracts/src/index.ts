import createClient, { type ClientOptions } from 'openapi-fetch';
import type { components, paths } from './schema';

export type { components, paths };
export type HealthStatus = components['schemas']['HealthStatus'];
export type PreferencesView = components['schemas']['PreferencesView'];

export const createApiClient = (options?: ClientOptions) => createClient<paths>(options);
export type ApiClient = ReturnType<typeof createApiClient>;

/** A refusal from the host, or the client's own observation that it could not be reached. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string[]>;
  readonly retryAfterSeconds: number;
  /** Record IDs that explain the refusal, such as the way round a forbidden cycle. */
  readonly path: string[];
  /** A value that would be accepted instead, such as the next time the clock shows. */
  readonly suggestion: string | null;

  constructor(
    status: number,
    code: string,
    fields: Record<string, string[]> = {},
    retryAfterSeconds = 0,
    path: string[] = [],
    suggestion: string | null = null,
  ) {
    super(code);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfterSeconds = retryAfterSeconds;
    this.path = path;
    this.suggestion = suggestion;
  }
}

interface Problem {
  code?: string;
  errors?: Record<string, string[]>;
  retryAfterSeconds?: number;
  path?: string[];
  suggestion?: string;
}

interface Outcome<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** The reply's body, or an {@link ApiError}. */
export async function call<T>(request: Promise<Outcome<T>>): Promise<T> {
  let outcome: Outcome<T>;
  try {
    outcome = await request;
  } catch (failure) {
    // A transport may already have said what went wrong.
    throw failure instanceof ApiError ? failure : new ApiError(0, 'host.unreachable');
  }

  const { data, error, response } = outcome;
  if (response.ok) return data as T;

  const problem = (typeof error === 'object' && error !== null ? error : {}) as Problem;
  throw new ApiError(
    response.status,
    problem.code ?? 'server.error',
    problem.errors,
    problem.retryAfterSeconds ?? undefined,
    problem.path,
    problem.suggestion,
  );
}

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
