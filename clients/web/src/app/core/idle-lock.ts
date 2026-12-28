import { computed, DestroyRef, DOCUMENT, effect, inject, Injectable, untracked } from '@angular/core';
import { Session } from './session';

export const idleLockMs = 15 * 60_000;
/** How long restricted records stay shown with nobody using the page. */
export const protectedIdleMs = 5 * 60_000;
const reportEveryMs = 30_000;
const checkEveryMs = 10_000;
const activityKey = 'omnethry.lastActivity';
const activity = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll', 'visibilitychange'];

/**
 * Locks after 15 minutes without the owner, and hides restricted records after 5, counting
 * activity in any tab.
 */
@Injectable({ providedIn: 'root' })
export class IdleLock {
  private readonly session = inject(Session);
  private readonly open = computed(() => this.session.view() === 'shell' || this.session.view() === 'setup');
  private lastSeen = Date.now();
  private lastReported = 0;
  private lastKept = 0;

  constructor() {
    const document = inject(DOCUMENT);
    const noticed = () => this.note();
    // Capture, so that scrolling inside a pane counts too.
    for (const type of activity) document.addEventListener(type, noticed, { capture: true, passive: true });
    // Closing the tab hides what was restricted.
    const leaving = () => this.session.closeProtectedNow();
    addEventListener('pagehide', leaving);
    const timer = setInterval(() => this.check(), checkEveryMs);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      removeEventListener('pagehide', leaving);
      for (const type of activity) document.removeEventListener(type, noticed, { capture: true });
    });

    // Signing in or unlocking starts the clock again.
    effect(() => {
      if (this.open() && untracked(() => this.session.report()?.status) === 'active') this.remember(Date.now());
    });
  }

  private check(): boolean {
    if (!this.open() || this.session.report()?.status !== 'active') return false;
    const idle = Date.now() - this.lastActivity();
    if (idle >= protectedIdleMs && this.session.report()?.protectedUntil) void this.session.closeProtected();
    if (idle < idleLockMs) return false;

    void this.session.lock();
    return true;
  }

  private note(): void {
    // The check comes first, so that waking a sleeping computer does not revive the session.
    if (this.check() || !this.open() || this.session.report()?.status !== 'active') return;

    const now = Date.now();
    this.remember(now);
    if (now - this.lastReported >= reportEveryMs) {
      this.lastReported = now;
      void this.session.reportActivity();
    }
    if (this.session.report()?.protectedUntil && now - this.lastKept >= reportEveryMs) {
      this.lastKept = now;
      void this.session.keepProtected();
    }
  }

  private lastActivity(): number {
    try {
      return Math.max(this.lastSeen, Number(localStorage.getItem(activityKey)) || 0);
    } catch {
      return this.lastSeen;
    }
  }

  private remember(time: number): void {
    this.lastSeen = time;
    try {
      localStorage.setItem(activityKey, String(time));
    } catch {
      // Then each tab counts for itself.
    }
  }
}
