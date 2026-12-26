import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { PasswordSheet } from '../password-sheet';
import type { Invitation } from './invitation';
import { HostLink, redeem, type ChangeNotice, type HostLinkState } from './link';
import { native } from './native';
import { store, StoreUnreadable } from './store';
import { vault, type Pairing } from './vault';

const intervalMs = 15_000;

export type Phase = 'loading' | 'unpaired' | 'paired' | 'unreadable';

interface Device {
  phase: Phase;
  /** The computer ended this pairing, rather than the owner doing it here. */
  unpairedByHost: boolean;
  link: HostLink | null;
  pairing: Pairing | null;
  host: HostLinkState;
  retry(): void;
  pair(invitation: Invitation, label: string): Promise<void>;
  /** Tells the computer to unpair this phone, then forgets it here. */
  unpair(): Promise<void>;
  /** Removes the pairing and everything kept for it from this phone. */
  forget(): Promise<void>;
  resetStore(): Promise<void>;
  subscribe(listener: (notice: ChangeNotice) => void): () => void;
}

const DeviceContext = createContext<Device | null>(null);

/** Removes every trace of a pairing: local data, its key, the tokens and the signing key. */
async function wipe(): Promise<void> {
  await store.destroy();
  await vault.clear();
  await native.deleteDeviceKey();
}

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [link, setLink] = useState<HostLink | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [host, setHost] = useState<HostLinkState>('checking');
  const [unpairedByHost, setUnpairedByHost] = useState(false);
  const [asking, setAsking] = useState(false);
  const waiting = useRef<((confirmed: boolean) => void)[]>([]);
  const listeners = useRef(new Set<(notice: ChangeNotice) => void>());
  const current = useRef<HostLink | null>(null);
  // While this phone is unpairing itself, the computer no longer knowing it is no news.
  const leaving = useRef(false);

  const answer = useCallback((confirmed: boolean) => {
    setAsking(false);
    for (const resolve of waiting.current.splice(0)) resolve(confirmed);
  }, []);

  const forget = useCallback(
    async (byHost = false) => {
      answer(false);
      current.current?.close();
      current.current = null;
      setLink(null);
      setPairing(null);
      await wipe();
      setUnpairedByHost(byHost);
      setPhase('unpaired');
    },
    [answer],
  );

  const open = useCallback(
    async (saved: Pairing) => {
      const created: HostLink = new HostLink(native, saved, {
        async save(next) {
          await vault.savePairing(next);
          setPairing(next);
        },
        unpaired: () => {
          if (!leaving.current) void forget(true);
        },
        askPassword: () =>
          new Promise((resolve) => {
            waiting.current.push(resolve);
            setAsking(true);
          }),
      });
      try {
        await store.check();
      } catch (error) {
        if (!(error instanceof StoreUnreadable)) throw error;
        setPairing(saved);
        setPhase('unreadable');
        return;
      }
      leaving.current = false;
      current.current = created;
      setHost('checking');
      setLink(created);
      setPairing(saved);
      setUnpairedByHost(false);
      setPhase('paired');
    },
    [forget],
  );

  useEffect(() => {
    void (async () => {
      const saved = await vault.pairing().catch(() => null);
      if (saved) await open(saved);
      else setPhase('unpaired');
    })();
  }, [open]);

  const check = useCallback(async () => {
    if (!link) return;
    const result = await link.check();
    // Data kept from before a restore may no longer be true.
    if (result.epochChanged) await store.clearCache();
    setHost(result.state);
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

  const value = useMemo<Device>(
    () => ({
      phase,
      unpairedByHost,
      link,
      pairing,
      host,
      retry() {
        setHost('checking');
        void check();
      },
      async pair(invitation, label) {
        const next = await redeem(native, invitation, label);
        await vault.savePairing(next);
        await open(next);
      },
      async unpair() {
        if (!link) return;
        leaving.current = true;
        try {
          await link.command('device.revoke', {}, { subjectId: link.pairing.deviceId });
        } catch (error) {
          leaving.current = false;
          throw error;
        }
        await forget();
      },
      forget: () => forget(),
      async resetStore() {
        await store.destroy();
        const saved = await vault.pairing();
        if (saved) await open(saved);
      },
      subscribe(listener) {
        listeners.current.add(listener);
        return () => listeners.current.delete(listener);
      },
    }),
    [phase, unpairedByHost, link, pairing, host, check, open, forget],
  );

  return (
    <DeviceContext value={value}>
      {children}
      {asking && link && <PasswordSheet link={link} onDone={answer} />}
    </DeviceContext>
  );
}

export function useDevice(): Device {
  const device = use(DeviceContext);
  if (!device) throw new Error('DeviceProvider is missing.');
  return device;
}

/** Runs `reload` once, and again whenever the host says one of these topics changed. */
export function useFollow(topics: string[], reload: () => void) {
  const { subscribe } = useDevice();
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
  }, [subscribe, wanted]);
}
