import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { checkHost, HostState } from '@omnethry/contracts';
import { API_CLIENT } from './api-client';

const intervalMs = 15_000;
const timeoutMs = 5_000;

@Injectable({ providedIn: 'root' })
export class HostStatus {
  private readonly client = inject(API_CLIENT);
  private readonly current = signal<HostState | 'checking'>('checking');
  readonly state = this.current.asReadonly();

  constructor() {
    const check = () => void this.check();
    const timer = setInterval(check, intervalMs);
    addEventListener('online', check);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      removeEventListener('online', check);
    });
    check();
  }

  retry(): void {
    this.current.set('checking');
    void this.check();
  }

  private async check(): Promise<void> {
    this.current.set(await checkHost(this.client, AbortSignal.timeout(timeoutMs)));
  }
}
