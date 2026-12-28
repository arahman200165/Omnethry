import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { forgetViewed } from '../files/viewed';
import { PasswordSheet, type Purpose } from '../password-sheet';
import { drafts } from '../notes/drafts';
import { noteSessions } from '../notes/sessions';
import { queue } from '../queue/queue';
import { uploads } from '../queue/uploads';
import { schedule } from '../schedule';
import { activity, choosing } from './activity';
import { ending, lastEnding, type Ended } from './ending';
import type { Invitation } from './invitation';
import { HostLink, redeem, type ChangeNotice, type HostLinkState } from './link';
import { native } from './native';
import { dropPurged } from './purge';
import { store, StoreUnreadable } from './store';
import { vault, type Pairing } from './vault';

const intervalMs = 15_000;
/** Restricted records are hidden again after this long without the owner doing anything. */
const protectedIdleMs = 5 * 60_000;

export type Phase = 'loading' | 'unpaired' | 'paired' | 'unreadable';

interface Device {
  phase: Phase;
  /** How the last pairing ended, if it did while the app was open. */
  ended: Ended | null;
  /** Captures kept on a phone that is not paired. */
  held: number;
  /** Notes with unsaved text kept on a phone that is not paired. */
  heldDrafts: number;
  /** When the computer last answered. */
  contact: string | null;
  link: HostLink | null;
  pairing: Pairing | null;
  host: HostLinkState;
  /** Whether restricted records are shown. */
  restricted: boolean;
  /** Which drawing of the screens this is, or none while restricted records are being put away. */
  drawing: number | null;
  /** Asks the owner to prove who they are, and shows restricted records if they do. */
  showRestricted(): Promise<boolean>;
  hideRestricted(): Promise<void>;
  retry(): void;
  /** Sends the waiting captures now, if the computer answers. */
  send(): void;
  pair(invitation: Invitation, label: string): Promise<void>;
  /** Tells the computer to unpair this phone, then forgets it here, keeping unsent captures if asked. */
  unpair(keep: boolean): Promise<void>;
  /** The same without telling the computer. */
  forget(keep: boolean): Promise<void>;
  resetStore(): Promise<void>;
  subscribe(listener: (notice: ChangeNotice) => void): () => void;
}

const DeviceContext = createContext<Device | null>(null);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [link, setLink] = useState<HostLink | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [host, setHost] = useState<HostLinkState>('checking');
  const [ended, setEnded] = useState<Ended | null>(null);
  const [held, setHeld] = useState(0);
  const [heldDrafts, setHeldDrafts] = useState(0);
  const [contact, setContact] = useState<string | null>(null);
  const [asking, setAsking] = useState<Purpose | null>(null);
  const [restricted, setRestricted] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [drawn, setDrawn] = useState(0);
  const shown = useRef(false);
  const waiting = useRef<((confirmed: boolean) => void)[]>([]);
  const listeners = useRef(new Set<(notice: ChangeNotice) => void>());
  const current = useRef<HostLink | null>(null);
  // The link that has asked what was deleted while it was away.
  const caughtUp = useRef<HostLink | null>(null);
  // The same function for good, so that following a topic does not start over with each render.
  const subscribe = useCallback((listener: (notice: ChangeNotice) => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  const answer = useCallback((confirmed: boolean) => {
    setAsking(null);
    for (const resolve of waiting.current.splice(0)) resolve(confirmed);
  }, []);

  const ask = useCallback(
    (purpose: Purpose) =>
      new Promise<boolean>((resolve) => {
        waiting.current.push(resolve);
        // One question at a time: whoever asked first says what it is about.
        setAsking((current) => current ?? purpose);
      }),
    [],
  );

  const hideRestricted = useCallback(async () => {
    if (!shown.current) return;
    shown.current = false;
    // The screens go first, so that nothing stays in view while the computer is told.
    setHiding(true);
    // What was typed into a restricted note is saved, or put away, while the computer still takes it.
    await noteSessions.conceal().catch(() => undefined);
    await current.current?.closeProtected().catch(() => undefined);
    await forgetViewed().catch(() => undefined);
    setRestricted(false);
    setDrawn((times) => times + 1);
    setHiding(false);
  }, []);

  const showRestricted = useCallback(async () => {
    if (shown.current) return true;
    if (!(await ask('open'))) return false;
    activity.touch();
    shown.current = true;
    noteSessions.reveal();
    setRestricted(true);
    return true;
  }, [ask]);

  // The app and the background task can both find that a pairing has ended.
  useEffect(
    () =>
      ending.subscribe({
        // Closed first, so that nothing still on its way writes the pairing back.
        starting() {
          answer(false);
          shown.current = false;
          setRestricted(false);
          void noteSessions.conceal();
          current.current?.close();
          current.current = null;
        },
        ended(result) {
          setLink(null);
          setPairing(null);
          setContact(null);
          setHeld(result.held);
          setHeldDrafts(result.drafts);
          setEnded(result);
          setPhase('unpaired');
        },
      }),
    [answer],
  );

  const open = useCallback(
    async (saved: Pairing) => {
      const created: HostLink = new HostLink(native, saved, {
        load: vault.pairing,
        async save(next) {
          await vault.savePairing(next);
          setPairing(next);
        },
        unpaired: () => ending.byHost('ended'),
        revoked: () => ending.byHost('revoked'),
        askPassword: () => ask('confirm'),
        askApproval: () => ask('approve'),
      });
      try {
        await store.check();
      } catch (error) {
        if (!(error instanceof StoreUnreadable)) throw error;
        setPairing(saved);
        setPhase('unreadable');
        return;
      }
      ending.setLeaving(false);
      await lastEnding.forget();
      // The app starts with restricted records hidden, whatever the computer remembers of it.
      void created.closeProtected().catch(() => undefined);
      current.current = created;
      setContact(await store.read<string>('contact'));
      setHost('checking');
      setLink(created);
      setPairing(saved);
      setEnded(null);
      setHeld(0);
      setHeldDrafts(0);
      setPhase('paired');
      void schedule();
    },
    [ask],
  );

  useEffect(() => {
    void (async () => {
      const saved = await vault.pairing().catch(() => null);
      if (saved) return open(saved);
      const how = await lastEnding.read().catch(() => null);
      let held = 0;
      let notes = 0;
      // Captures and drafts may have been kept when an earlier pairing ended. Without a key, none.
      if (await vault.storeKey().catch(() => null)) {
        try {
          await store.check();
        } catch (error) {
          if (!(error instanceof StoreUnreadable)) throw error;
          setPhase('unreadable');
          return;
        }
        held = await queue.count();
        notes = await drafts.count();
        if (held === 0 && notes === 0) await store.destroy();
        setHeld(held);
        setHeldDrafts(notes);
      }
      if (how) setEnded({ how, held, drafts: notes });
      setPhase('unpaired');
    })();
  }, [open]);

  // Once the last thing kept is gone, so is the database that held it.
  const keeping = held + heldDrafts > 0;
  useEffect(() => {
    if (phase !== 'unpaired' || !keeping) return;
    const recount = () =>
      void Promise.all([queue.count(), drafts.count()]).then(async ([captures, notes]) => {
        if (captures === 0 && notes === 0) {
          await store.destroy();
          await vault.clear();
        }
        setHeld(captures);
        setHeldDrafts(notes);
      });
    const stops = [queue.subscribe(recount), drafts.subscribe(recount)];
    return () => stops.forEach((stop) => stop());
  }, [phase, keeping]);

  const check = useCallback(async () => {
    if (!link) return;
    const result = await link.check();
    if (link.closed) return;
    // Data kept from before a restore may no longer be true.
    if (result.epochChanged) {
      await store.clearCache();
      // Set again from what the computer has now.
      native.clearReminders();
    }
    setHost(result.state);
    if (result.state !== 'ready') {
      // Back in reach, it asks again what it missed.
      caughtUp.current = null;
      // Nothing can be sent, so nothing keeps the app awake for it.
      uploads.stopNotice();
      return;
    }
    const now = new Date().toISOString();
    setContact(now);
    await store.write('contact', now);
    // Not waited for: a long queue must not hold up following what changes. What was deleted for
    // good is dropped before anything is sent.
    const catchUp = caughtUp.current === link ? Promise.resolve() : dropPurged(link);
    caughtUp.current = link;
    void catchUp
      .then(() => queue.drain(link))
      .then(() => queue.report(link))
      .catch(() => undefined);
  }, [link]);

  // Only while the app is in front: Android would stop a connection held in the background anyway.
  useEffect(() => {
    if (!link) return;
    let stop: (() => void) | null = null;
    const start = () => {
      void check().then(() => {
        stop ??= link.listen((notice) => {
          // Every change to a pairing is announced, so this is when to find out about our own.
          if (notice.topic === 'devices' || notice.topic === 'network' || notice.topic === 'session') void check();
          if (notice.topic === 'record' || notice.topic === 'resync') void dropPurged(link);
          for (const listener of listeners.current) listener(notice);
        });
      });
    };
    const pause = () => {
      stop?.();
      stop = null;
    };

    if (AppState.currentState !== 'background') start();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') void check();
    }, intervalMs);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') start();
      else if (next === 'background') pause();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
      pause();
    };
  }, [link, check]);

  // Restricted records stay shown only while the owner is here.
  useEffect(() => {
    if (!link || !restricted) return;
    let kept = Date.now();
    const look = () => {
      if (Date.now() - activity.last() >= protectedIdleMs) return void hideRestricted();
      if (activity.last() <= kept) return;
      kept = Date.now();
      link.keepProtected().catch((error: unknown) => {
        if ((error as { code?: string }).code === 'protected.closed') void hideRestricted();
      });
    };
    const timer = setInterval(look, intervalMs);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background' && !choosing()) void hideRestricted();
      else if (next === 'active') look();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [link, restricted, hideRestricted]);

  const value = useMemo<Device>(
    () => ({
      phase,
      ended,
      held,
      heldDrafts,
      contact,
      link,
      pairing,
      host,
      restricted,
      drawing: hiding ? null : drawn,
      showRestricted,
      hideRestricted,
      retry() {
        setHost('checking');
        void check();
      },
      send() {
        void check();
      },
      async pair(invitation, label) {
        const next = await redeem(native, invitation, label);
        // Anything still queued from before waits for the owner to ask.
        if (await vault.storeKey()) await queue.hold().catch(() => undefined);
        await vault.savePairing(next);
        await open(next);
      },
      async unpair(keep) {
        if (!link) return;
        // The computer forgetting this phone is what was asked, and no news.
        ending.setLeaving(true);
        try {
          await link.command('device.revoke', {}, { subjectId: link.pairing.deviceId });
        } catch (error) {
          ending.setLeaving(false);
          throw error;
        }
        await ending.end(keep ? 'keep' : 'delete');
      },
      forget: (keep) => ending.end(keep ? 'keep' : 'delete'),
      async resetStore() {
        await store.destroy();
        const saved = await vault.pairing();
        if (saved) return open(saved);
        await vault.clear();
        setHeld(0);
        setHeldDrafts(0);
        setPhase('unpaired');
      },
      subscribe,
    }),
    [
      phase,
      ended,
      held,
      heldDrafts,
      contact,
      link,
      pairing,
      host,
      restricted,
      hiding,
      drawn,
      showRestricted,
      hideRestricted,
      check,
      open,
      subscribe,
    ],
  );

  return (
    <DeviceContext value={value}>
      {children}
      {asking && link && <PasswordSheet key={asking} link={link} purpose={asking} onDone={answer} />}
    </DeviceContext>
  );
}

export function useDevice(): Device {
  const device = use(DeviceContext);
  if (!device) throw new Error('DeviceProvider is missing.');
  return device;
}

/**
 * Runs `reload` whenever the host says one of these topics changed, and at the start and again when
 * the host comes or goes.
 */
export function useFollow(topics: string[], reload: () => void) {
  const { subscribe, link, host, restricted } = useDevice();
  const latest = useRef(reload);
  const wanted = topics.join();
  useEffect(() => {
    latest.current = reload;
  });
  useEffect(() => {
    latest.current();
    return subscribe((notice) => {
      if (notice.topic === 'resync' || wanted.split(',').includes(notice.topic)) latest.current();
    });
  }, [subscribe, wanted, link, host, restricted]);
}
