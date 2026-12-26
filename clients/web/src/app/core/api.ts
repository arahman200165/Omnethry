import { MessageKey, MessageValues } from '@omnethry/design';

/** A refusal from the host, or the client's own observation that it could not be reached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly fields: Record<string, string[]> = {},
    readonly retryAfterSeconds = 0,
  ) {
    super(code);
  }
}

interface Problem {
  code?: string;
  errors?: Record<string, string[]>;
  retryAfterSeconds?: number;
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
  } catch {
    throw new ApiError(0, 'host.unreachable');
  }

  const { data, error, response } = outcome;
  if (response.ok) return data as T;

  const problem = (typeof error === 'object' && error !== null ? error : {}) as Problem;
  throw new ApiError(
    response.status,
    problem.code ?? 'server.error',
    problem.errors,
    problem.retryAfterSeconds ?? undefined,
  );
}

export interface Message {
  key: MessageKey;
  values?: MessageValues;
}

const messages: Partial<Record<string, MessageKey>> = {
  'host.unreachable': 'error.unreachable',
  'request.invalid_fields': 'error.fields',
  'auth.invalid_credentials': 'error.invalidCredentials',
  'setup.code_invalid': 'error.setupCode',
  'setup.already_claimed': 'error.alreadyClaimed',
  'recovery.code_invalid': 'error.recoveryCode',
  epoch_mismatch: 'error.hostChanged',
  'command.expired': 'error.commandExpired',
  'host.local_only': 'devices.hostOnly',
  'network.off': 'pair.needsNetwork',
};

export function describe(error: unknown): Message {
  if (!(error instanceof ApiError)) return { key: 'error.unexpected' };
  if (error.code === 'rate_limited') return { key: 'error.rateLimited', values: { seconds: error.retryAfterSeconds } };
  return { key: messages[error.code] ?? 'error.unexpected' };
}

const fieldMessages: Partial<Record<string, MessageKey>> = {
  'password.too_short': 'error.passwordTooShort',
  'password.too_long': 'error.passwordTooLong',
  'password.too_common': 'error.passwordTooCommon',
  'password.incorrect': 'error.passwordIncorrect',
  'user_name.invalid': 'error.userName',
  'preference.unsupported': 'error.unsupported',
  'device.label_invalid': 'error.deviceName',
  'network.address_unavailable': 'network.problem.address',
  'network.port_invalid': 'error.port',
};

export function describeFields(error: unknown): Record<string, MessageKey> {
  if (!(error instanceof ApiError)) return {};
  return Object.fromEntries(
    Object.entries(error.fields).map(([field, codes]) => [field, fieldMessages[codes[0]] ?? 'error.unexpected']),
  );
}
