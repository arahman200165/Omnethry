import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { components } from '@omnethry/contracts';
import { API_CLIENT } from './api-client';
import { ApiError, call } from './api';
import { PasswordPrompt } from './password-prompt';

export type SessionReport = components['schemas']['SessionReport'];
export type View = 'loading' | 'unreachable' | 'setup' | 'signIn' | 'locked' | 'shell';

const lockKey = 'omnethry.locked';
const pollMs = 30_000;

/**
 * Where this browser stands with the host. The host decides; the one thing the client decides for
 * itself is to hide content early, so that a lock takes effect even when the host cannot be reached.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly client = inject(API_CLIENT);
  private readonly prompt = inject(PasswordPrompt);
  private readonly current = signal<SessionReport | undefined>(undefined);
  private readonly failed = signal(false);
  private readonly concealed = signal(readFlag());
  private latest = 0;

  readonly report = this.current.asReadonly();

  readonly view = computed<View>(() => {
    const report = this.current();
    if (!report) return this.failed() ? 'unreachable' : 'loading';

    switch (report.status) {
      case 'unclaimed':
        return 'setup';
      case 'signedOut':
        return 'signIn';
      case 'locked':
        return 'locked';
      case 'active':
        if (this.concealed()) return 'locked';
        return report.setupStep === 'complete' ? 'shell' : 'setup';
    }
  });

  constructor() {
    this.client.use({
      onResponse: ({ request, response }) => {
        // The session ended or locked somewhere else.
        if ([401, 423].includes(response.status) && !request.url.endsWith('/auth/session')) void this.refresh();
      },
    });

    const poll = setInterval(() => void this.refresh(), pollMs);
    // Another tab locked or unlocked.
    const follow = (event: StorageEvent) => {
      if (event.key === lockKey) {
        this.concealed.set(event.newValue !== null);
        void this.refresh();
      }
    };
    // A page restored from the back-forward cache must not show what it held.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void this.refresh();
    };
    addEventListener('storage', follow);
    addEventListener('pageshow', restored);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(poll);
      removeEventListener('storage', follow);
      removeEventListener('pageshow', restored);
    });
    void this.refresh();
  }

  async refresh(): Promise<void> {
    await this.load();
    // Locked here while the host did not hear of it.
    if (this.current()?.status === 'active' && this.concealed()) await this.sendLock();
  }

  private async load(): Promise<void> {
    const attempt = ++this.latest;
    try {
      const report = await call(this.client.GET('/api/v1/auth/session'));
      // An older answer arriving late would undo a newer one.
      if (attempt !== this.latest) return;

      this.current.set(report);
      this.failed.set(false);
      if (report.status === 'signedOut' || report.status === 'unclaimed') this.reveal();
    } catch {
      if (attempt === this.latest) this.failed.set(true);
    }
  }

  async claim(body: components['schemas']['ClaimRequest']): Promise<void> {
    await call(this.client.POST('/api/v1/setup/claim', { body }));
    await this.entered();
  }

  async signIn(body: components['schemas']['SignInRequest']): Promise<void> {
    await call(this.client.POST('/api/v1/auth/sign-in', { body }));
    await this.entered();
  }

  async recover(body: components['schemas']['RecoverRequest']): Promise<void> {
    await call(this.client.POST('/api/v1/auth/recover', { body }));
    await this.entered();
  }

  async unlock(password: string): Promise<void> {
    await call(this.client.POST('/api/v1/auth/unlock', { body: { password }, headers: this.epochHeader() }));
    await this.entered();
  }

  async changePassword(body: components['schemas']['ChangePasswordRequest']): Promise<void> {
    await call(this.client.POST('/api/v1/auth/password', { body, headers: this.epochHeader() }));
  }

  async generateRecoveryCodes(password?: string): Promise<string[]> {
    const reply = await call(
      this.client.POST('/api/v1/auth/recovery-codes', {
        body: { password: password ?? null },
        headers: this.epochHeader(),
      }),
    );
    return reply.codes;
  }

  /** The key stored drafts are encrypted with. Only an unlocked session is given it. */
  async draftKey(): Promise<string> {
    const reply = await call(this.client.POST('/api/v1/drafts/key', { headers: this.epochHeader() }));
    return reply.key;
  }

  /** The owner used the page. Failure is not worth telling them: a lock is noticed on its own. */
  async reportActivity(): Promise<void> {
    try {
      await call(this.client.POST('/api/v1/auth/activity', { headers: this.epochHeader() }));
    } catch {
      // Unreachable or locked; the next poll says which.
    }
  }

  /** Hides the content at once, then tells the host. */
  async lock(): Promise<void> {
    this.concealed.set(true);
    store(lockKey, '1');
    if (this.current()?.status === 'active') await this.sendLock();
  }

  private readonly left = signal(0);
  /** Counts the times the owner chose to sign out here. A session that merely ends does not. */
  readonly signOuts = this.left.asReadonly();

  async signOut(): Promise<void> {
    await this.command('session.revoke', {}, { subjectId: this.current()?.sessionId });
    this.reveal();
    this.left.update((count) => count + 1);
    await this.refresh();
  }

  async signOutEverywhere(unpairDevices = false): Promise<void> {
    await this.command('session.revoke_all', { unpairDevices });
    this.left.update((count) => count + 1);
    await this.refresh();
  }

  async createPairing(): Promise<components['schemas']['PairingReply']> {
    return this.stepUp(() => call(this.client.POST('/api/v1/pairings', { headers: this.epochHeader() })));
  }

  async confirmPassword(password: string): Promise<void> {
    await call(this.client.POST('/api/v1/auth/confirm', { body: { password }, headers: this.epochHeader() }));
  }

  /**
   * Sends one change. Repeating a `commandId` cannot apply it twice; a repeat must also carry the
   * first attempt's `occurredAt`, or the host takes it for a different request.
   */
  async command(
    type: string,
    payload: object,
    options: { subjectId?: string | null; expectedRevision?: number; commandId?: string; occurredAt?: string } = {},
  ): Promise<components['schemas']['CommandReceipt']> {
    const body = {
      type,
      version: 1,
      commandId: options.commandId ?? crypto.randomUUID(),
      epoch: this.current()?.epoch,
      subjectId: options.subjectId,
      expectedRevision: options.expectedRevision,
      occurredAt: options.occurredAt ?? new Date().toISOString(),
      payload,
    };
    return this.stepUp(() => call(this.client.POST('/api/v1/commands', { body })));
  }

  /** Where the host wants the password again, asks for it and sends the same request once more. */
  private async stepUp<T>(action: () => Promise<T>): Promise<T> {
    // Read before the first wait, while the control that was used still has focus.
    const opener = document.activeElement as HTMLElement | null;
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'auth.password_required') throw error;
      const confirmed = await this.prompt.ask();
      setTimeout(() => opener?.focus());
      if (!confirmed) throw new ApiError(403, 'auth.cancelled');
      return action();
    }
  }

  private async sendLock(): Promise<void> {
    try {
      await this.command('session.lock', {}, { subjectId: this.current()?.sessionId });
      // Not refresh, which would send the lock again if the host still called the session open.
      await this.load();
    } catch (error) {
      // The content stays hidden; the next poll tries again.
      if (!(error instanceof ApiError)) throw error;
    }
  }

  private async entered(): Promise<void> {
    this.reveal();
    await this.refresh();
  }

  private reveal(): void {
    this.concealed.set(false);
    store(lockKey, null);
  }

  private epochHeader(): Record<string, string> {
    return { 'If-Omnethry-Epoch': this.current()?.epoch ?? '' };
  }
}

function readFlag(): boolean {
  try {
    return localStorage.getItem(lockKey) !== null;
  } catch {
    return false;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked; the lock then holds for this tab only.
  }
}
