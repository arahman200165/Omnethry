import { ApiError, call, createApiClient, type ApiClient, type components } from '@omnethry/contracts';
import { parseAddress, normalizeCode, type Invitation } from './invitation';
import type { OmnethryNative } from './native';
import type { Pairing } from './vault';

export type HostLinkState = 'checking' | 'ready' | 'unavailable' | 'unreachable' | 'changed';
export type ChangeNotice = components['schemas']['ChangeNotice'];

/** openapi-fetch builds addresses on this, and the transport puts the real one in its place. */
const placeholder = 'https://host.invalid';

/** A little under the host's ten minutes, counted on this phone's clock from when the token arrived. */
const accessMs = 9 * 60_000;

const unpairedCodes = ['device.unpaired', 'device.grant_invalid'];

export type CommandReceipt = components['schemas']['CommandReceipt'];

/**
 * A refresh token works once. The app and the background task must not use one at the same time, or
 * the computer would take the second for a stolen one.
 */
let renewals: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = renewals.then(work, work);
  renewals = next.catch(() => undefined);
  return next;
}

export interface LinkEvents {
  /** The pairing as last saved, which another link may have renewed since. */
  load?(): Promise<Pairing | null>;
  /** The pairing changed and must be kept: a new refresh token, epoch or set of addresses. */
  save(pairing: Pairing): Promise<void>;
  /** The host no longer knows this phone, and did not say it was unpaired on purpose. */
  unpaired(): void | Promise<void>;
  /** This phone was unpaired on purpose, from somewhere else. */
  revoked?(): void | Promise<void>;
  /** Asks the owner for the password. Answers whether the host accepted it. */
  askPassword(): Promise<boolean>;
  /** Asks the owner to approve one change, by fingerprint or password. */
  askApproval?(): Promise<boolean>;
}

/** What a phone proves itself for: showing restricted records, or one change that needs it. */
export type ProofPurpose = 'open' | 'approve';

const closePath = '/api/v1/auth/protected/close';

export interface CommandOptions {
  subjectId?: string;
  expectedRevision?: number;
  commandId?: string;
  occurredAt?: string;
  /** For a change made earlier, the history it was made in. */
  epoch?: string;
}

async function exchange(
  native: OmnethryNative,
  addresses: string[],
  pin: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | null,
) {
  let changed = false;
  for (const address of addresses) {
    try {
      const reply = await native.request(`https://${address}${path}`, method, headers, body, pin);
      return { address, reply };
    } catch (error) {
      changed ||= (error as { code?: string }).code === 'certificate_mismatch';
    }
  }
  throw new ApiError(0, changed ? 'host.changed' : 'host.unreachable');
}

function parse<T>(status: number, body: string): T {
  const content = (body ? JSON.parse(body) : {}) as T & { code?: string; retryAfterSeconds?: number; errors?: never };
  if (status >= 200 && status < 300) return content;
  throw new ApiError(status, content.code ?? 'server.error', content.errors, content.retryAfterSeconds);
}

/**
 * Makes this phone a device of the computer that showed the invitation. The key is checked before
 * the code is sent, and the code is signed with a key that never leaves the phone.
 */
export async function redeem(native: OmnethryNative, invitation: Invitation, label: string): Promise<Pairing> {
  const { pin } = invitation;
  const json = { 'Content-Type': 'application/json' };
  // Finds an address that answers with the right key, before anything is spent.
  const { address } = await exchange(native, invitation.addresses, pin, 'GET', '/health/ready', {}, null);

  const code = normalizeCode(invitation.code);
  const publicKey = await native.createDeviceKey();
  const signature = await native.sign(`omnethry-pair-v1\n${code}\n${publicKey}`);
  const { reply } = await exchange(
    native,
    [address],
    pin,
    'POST',
    '/api/v1/pairings/redeem',
    json,
    JSON.stringify({ code, publicKey, signature, label }),
  );
  const grant = parse<components['schemas']['RedeemReply']>(reply.status, reply.body);
  return {
    deviceId: grant.deviceId,
    refreshToken: grant.refreshToken,
    pin,
    addresses: [address, ...invitation.addresses.filter((other) => other !== address)],
    installationId: grant.installationId,
    epoch: grant.epoch,
  };
}

/** Everything a paired phone says to its host goes through here. */
export class HostLink {
  readonly client: ApiClient;
  private access: { token: string; until: number } | null = null;
  private renewing: Promise<string> | null = null;
  private working: string | null = null;
  private ended = false;
  // Restricted records are to be closed on the computer before anything else is asked of it.
  private owesClose = false;
  private closing: Promise<void> | null = null;

  constructor(
    private readonly native: OmnethryNative,
    private current: Pairing,
    private readonly events: LinkEvents,
  ) {
    this.client = createApiClient({ baseUrl: placeholder, fetch: (request) => this.send(request) });
  }

  get pairing(): Pairing {
    return this.current;
  }

  /** The pairing this link served is over. */
  get closed(): boolean {
    return this.ended;
  }

  private get addresses(): string[] {
    const all = this.current.addresses;
    return this.working && all.includes(this.working)
      ? [this.working, ...all.filter((address) => address !== this.working)]
      : all;
  }

  private async exchange(method: string, path: string, headers: Record<string, string>, body: string | null) {
    const { address, reply } = await exchange(
      this.native,
      this.addresses,
      this.current.pin,
      method,
      path,
      headers,
      body,
    );
    this.working = address;
    return reply;
  }

  private async send(request: Request): Promise<Response> {
    const path = request.url.slice(placeholder.length);
    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => (headers[name] = value));
    const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.text();

    if (path !== closePath) await this.settle();
    const attempt = async () =>
      this.exchange(request.method, path, { ...headers, Authorization: `Bearer ${await this.token()}` }, body);
    let reply = await attempt();
    if (reply.status === 401) {
      this.access = null;
      reply = await attempt();
    }

    const empty = reply.status === 204 || reply.status === 205 || reply.status === 304;
    return new Response(empty ? null : reply.body, { status: reply.status, headers: reply.headers });
  }

  /** An access token that is still good, renewing it if not. Only one renewal runs at a time. */
  private token(): Promise<string> {
    if (this.access && Date.now() < this.access.until) return Promise.resolve(this.access.token);
    this.renewing ??= oneAtATime(() => this.renew()).finally(() => (this.renewing = null));
    return this.renewing;
  }

  private async renew(): Promise<string> {
    if (this.ended) throw new ApiError(401, 'device.unpaired');
    const saved = await this.events.load?.();
    if (saved && saved.deviceId === this.current.deviceId) this.current = saved;
    const { deviceId, refreshToken } = this.current;
    const signature = await this.native.sign(`omnethry-renew-v1\n${deviceId}\n${refreshToken}`);
    const reply = await this.exchange(
      'POST',
      '/api/v1/device/token',
      { 'Content-Type': 'application/json' },
      JSON.stringify({ deviceId, refreshToken, signature }),
    );
    let grant: components['schemas']['DeviceTokenReply'];
    try {
      grant = parse(reply.status, reply.body);
    } catch (error) {
      // Once this link is closed, the pairing has already been dealt with.
      if (!this.ended && error instanceof ApiError && error.status === 401) {
        if (error.code === 'device.revoked') await this.events.revoked?.();
        else if (unpairedCodes.includes(error.code)) await this.events.unpaired();
      }
      throw error;
    }

    // Kept before it is used: a token that was never saved would be lost with the app.
    await this.save({ ...this.current, refreshToken: grant.refreshToken });
    this.access = { token: grant.accessToken, until: Date.now() + accessMs };
    return grant.accessToken;
  }

  /** Called before this pairing is wiped, so that a request still on its way cannot write it back. */
  close(): void {
    this.ended = true;
    this.access = null;
  }

  private async save(pairing: Pairing): Promise<void> {
    if (this.ended) return;
    this.current = pairing;
    await this.events.save(pairing);
  }

  /** Whether the host answers, is still the same installation, and still knows this phone. */
  async check(): Promise<{ state: HostLinkState; epochChanged: boolean }> {
    try {
      const host = await call(this.client.GET('/api/v1/capabilities'));
      if (host.installationId !== this.current.installationId) return { state: 'changed', epochChanged: false };

      const epochChanged = host.epoch !== this.current.epoch;
      // What the host says it can be reached at now, after the one that just worked.
      const addresses = [...new Set([this.working!, ...host.addresses, ...this.current.addresses])].slice(0, 6);
      if (epochChanged || addresses.join() !== this.current.addresses.join()) {
        await this.save({ ...this.current, epoch: host.epoch, addresses });
      }
      return { state: 'ready', epochChanged };
    } catch (error) {
      const failure = error instanceof ApiError ? error : null;
      const state =
        failure?.code === 'host.changed' ? 'changed' : (failure?.status ?? 0) >= 500 ? 'unavailable' : 'unreachable';
      return { state, epochChanged: false };
    }
  }

  async setAddresses(addresses: string[]): Promise<void> {
    const valid = addresses.flatMap((text) => parseAddress(text)?.address ?? []);
    if (valid.length === 0) return;
    this.working = null;
    await this.save({ ...this.current, addresses: [...new Set(valid)] });
  }

  async confirmPassword(password: string): Promise<void> {
    await call(
      this.client.POST('/api/v1/auth/confirm', {
        body: { password },
        headers: { 'If-Omnethry-Epoch': this.current.epoch },
      }),
    );
  }

  private get epochHeader() {
    return { 'If-Omnethry-Epoch': this.current.epoch };
  }

  /** Shows restricted records to this phone, or approves the next change that needs it. */
  async prove(purpose: ProofPurpose, proof: { password: string } | { signature: string }): Promise<void> {
    const request = { body: proof, headers: this.epochHeader };
    await call(
      purpose === 'open'
        ? this.client.POST('/api/v1/auth/protected/open', request)
        : this.client.POST('/api/v1/auth/approve', request),
    );
  }

  /** Proves with the key that a fingerprint releases. False if the owner gave up on the fingerprint. */
  async proveByFingerprint(purpose: ProofPurpose, title: string, cancel: string): Promise<boolean> {
    const { challenge } = await call(
      this.client.POST('/api/v1/auth/fingerprint/challenge', { headers: this.epochHeader }),
    );
    const message = `omnethry-${purpose}-v1\n${this.current.deviceId}\n${challenge}`;
    const signature = await this.native.signWithFingerprint(message, title, cancel);
    if (!signature) return false;
    await this.prove(purpose, { signature });
    return true;
  }

  /** Lets this phone use a fingerprint from now on. The password says that the finger is the owner's. */
  async addFingerprint(password: string): Promise<void> {
    const publicKey = await this.native.createFingerprintKey();
    try {
      await call(
        this.client.POST('/api/v1/auth/fingerprint', { body: { password, publicKey }, headers: this.epochHeader }),
      );
    } catch (error) {
      await this.native.deleteFingerprintKey();
      throw error;
    }
  }

  /** Without its key this phone can prove nothing, whether or not the computer can be told. */
  async removeFingerprint(): Promise<void> {
    await this.native.deleteFingerprintKey();
    await call(this.client.POST('/api/v1/auth/fingerprint/remove', { headers: this.epochHeader })).catch(
      () => undefined,
    );
  }

  /** While the owner is at work, so that the computer does not close restricted records on them. */
  async keepProtected(): Promise<void> {
    await call(this.client.POST('/api/v1/auth/protected/keep', { headers: this.epochHeader }));
  }

  /** Hides restricted records from this phone. If the computer is away, it hears first on its return. */
  async closeProtected(): Promise<void> {
    this.owesClose = true;
    await this.settle();
  }

  private settle(): Promise<void> {
    if (!this.owesClose) return Promise.resolve();
    this.closing ??= call(this.client.POST(closePath, { headers: this.epochHeader }))
      .then(() => {
        this.owesClose = false;
      })
      .catch((error: unknown) => {
        // A computer that refuses has nothing left open for this phone as it now is.
        if (!(error instanceof ApiError && error.status >= 400 && error.status < 500)) throw error;
        this.owesClose = false;
      })
      .finally(() => (this.closing = null));
    return this.closing;
  }

  /** Whether a command sent earlier, and never answered, was applied. */
  async hasReceipt(commandId: string, epoch: string): Promise<boolean> {
    try {
      await call(
        this.client.GET('/api/v1/commands/{id}', {
          params: { path: { id: commandId } },
          headers: { 'If-Omnethry-Epoch': epoch },
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'receipt.unavailable') return false;
      throw error;
    }
  }

  /** Where and with what a file's bytes are sent or fetched, which native code does. */
  async target(path: string): Promise<{ url: string; headers: Record<string, string>; pin: string }> {
    await this.settle();
    const token = await this.token();
    return {
      url: `https://${this.addresses[0]}${path}`,
      headers: { Authorization: `Bearer ${token}`, 'If-Omnethry-Epoch': this.current.epoch },
      pin: this.current.pin,
    };
  }

  /** The token no longer works, or the address does not: both are found afresh next time. */
  stale(): void {
    this.access = null;
    this.working = null;
  }

  async reportPending(pendingCaptures: number): Promise<void> {
    await call(
      this.client.POST('/api/v1/device/status', {
        body: { pendingCaptures },
        headers: { 'If-Omnethry-Epoch': this.current.epoch },
      }),
    );
  }

  /** A change. Where the host wants proof first, it asks and sends the same change again. */
  async command(type: string, payload: unknown, options: CommandOptions = {}): Promise<CommandReceipt> {
    const body = {
      type,
      version: 1,
      commandId: options.commandId ?? this.native.randomUuid(),
      epoch: options.epoch ?? this.current.epoch,
      subjectId: options.subjectId,
      expectedRevision: options.expectedRevision,
      occurredAt: options.occurredAt ?? new Date().toISOString(),
      payload,
    };
    const run = () => call(this.client.POST('/api/v1/commands', { body }));
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const ask =
        error.code === 'auth.password_required'
          ? this.events.askPassword
          : error.code === 'auth.approval_required'
            ? this.events.askApproval
            : undefined;
      if (!ask) throw error;
      if (!(await ask())) throw new ApiError(403, 'auth.cancelled');
      return run();
    }
  }

  /**
   * Follows what changes on the host until the returned function is called. It reconnects by
   * itself, and reports `resync` whenever it may have missed something.
   */
  listen(notice: (change: ChangeNotice) => void): () => void {
    let id = '';
    let stopped = false;
    let delay = 2_000;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const again = () => {
      if (stopped) return;
      timer = setTimeout(() => void open(), delay);
      delay = Math.min(delay * 2, 30_000);
    };
    const open = async () => {
      try {
        const token = await this.token();
        if (stopped) return;
        id = this.native.randomUuid();
        this.native.openStream(
          id,
          `https://${this.addresses[0]}/api/v1/changes`,
          { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          this.current.pin,
        );
      } catch {
        again();
      }
    };
    const subscription = this.native.addListener('onStream', (event) => {
      if (stopped || event.id !== id) return;
      if (event.open) {
        delay = 2_000;
        notice({ topic: 'resync' });
      } else if (event.data !== undefined) {
        const change = JSON.parse(event.data) as ChangeNotice;
        if (change.topic !== 'ping') notice(change);
      } else if (event.closed !== undefined) {
        if (event.closed === 401) this.access = null;
        // Another address may be the one that works now.
        if (event.closed === 0) this.working = null;
        again();
      }
    });
    void open();

    return () => {
      stopped = true;
      clearTimeout(timer);
      subscription.remove();
      this.native.closeStream(id);
    };
  }
}
