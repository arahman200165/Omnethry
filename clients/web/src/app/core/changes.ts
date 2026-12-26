import { computed, DestroyRef, effect, inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { Subject } from 'rxjs';
import { Session } from './session';

/** `resync` is the client's own topic: notices may have been missed, so read again. */
export type ChangeNotice = components['schemas']['ChangeNotice'];

const name = 'omnethry.changes';
const retryMs = 10_000;

/**
 * What the host says has changed, for as long as this browser is signed in. One tab holds the
 * connection and tells the others, because a browser allows only a few to one host.
 */
@Injectable({ providedIn: 'root' })
export class Changes {
  private readonly session = inject(Session);
  private readonly notices = new Subject<ChangeNotice>();
  private readonly tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name);

  /** A locked session still listens, to hear that it was unlocked or ended. */
  private readonly signedIn = computed(() => {
    const status = this.session.report()?.status;
    return status === 'active' || status === 'locked';
  });

  readonly all = this.notices.asObservable();

  constructor() {
    if (this.tabs) this.tabs.onmessage = ({ data }) => this.notices.next(data as ChangeNotice);
    inject(DestroyRef).onDestroy(() => this.tabs?.close());

    effect((onCleanup) => {
      if (!this.signedIn() || typeof EventSource === 'undefined') return;
      const stop = new AbortController();
      this.lead(stop.signal);
      onCleanup(() => stop.abort());
    });
  }

  /** Waits for its turn to hold the connection, and holds it until told to stop. */
  private lead(stop: AbortSignal): void {
    const hold = () =>
      new Promise<void>((released) => {
        if (stop.aborted) return released();
        const close = this.connect();
        stop.addEventListener('abort', () => {
          close();
          released();
        });
      });

    if (!navigator.locks) void hold();
    // Rejects only when told to stop while still waiting.
    else navigator.locks.request(name, { signal: stop }, hold).catch(() => undefined);
  }

  private connect(): () => void {
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const open = () => {
      source = new EventSource('/api/v1/changes');
      source.onopen = () => this.publish({ topic: 'resync' });
      source.onmessage = ({ data }) => {
        const notice = JSON.parse(data as string) as ChangeNotice;
        if (notice.topic !== 'ping') this.publish(notice);
      };
      source.onerror = () => {
        // The browser reconnects by itself unless the host refused.
        if (source.readyState !== EventSource.CLOSED) return;
        void this.session.refresh();
        retry = setTimeout(open, retryMs);
      };
    };
    open();

    return () => {
      clearTimeout(retry);
      source.close();
    };
  }

  private publish(notice: ChangeNotice): void {
    this.notices.next(notice);
    this.tabs?.postMessage(notice);
  }
}
