import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Modal, View } from 'react-native';
import { useDevice } from './device/context';
import { native } from './device/native';
import { defaultLock, vault, type LockSettings } from './device/vault';
import { forgetViewed, sealViewed, unsealViewed } from './files/viewed';
import { t } from './i18n';
import { useTheme } from './theme';
import { Body, Button, Panel, styles } from './ui';

interface Lock {
  /** Whether the content is hidden just now. */
  covered: boolean;
  settings: LockSettings;
  /** False where the phone itself has no screen lock to ask for. */
  available: boolean;
  /** Changes the settings, after the owner unlocks: otherwise anyone holding the phone could. */
  change(next: LockSettings): Promise<void>;
  lockNow(): void;
}

const LockContext = createContext<Lock | null>(null);

/** How long the owner may be at the camera or a file picker before the app asks again. */
const chooserMs = 5 * 60_000;
let chooserUntil = 0;

/**
 * Runs something that shows the camera or a picker over the app. Coming back from it needs no
 * unlock: the owner never left.
 */
export async function whileChoosing<T>(show: () => Promise<T>): Promise<T> {
  chooserUntil = Date.now() + chooserMs;
  try {
    return await show();
  } finally {
    // The app's return can be heard of just after the answer. Nothing later is excused.
    setTimeout(() => (chooserUntil = 0), 2000);
  }
}

const hasScreenLock = async () =>
  (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;

/**
 * Covers the app until the phone's own unlock succeeds: when it starts, and when it comes back after
 * long enough away. What was on screen stays underneath, so nothing half typed is lost.
 */
export function LockProvider({ children }: { children: ReactNode }) {
  const { pairing, held, heldDrafts } = useDevice();
  // What is kept from an earlier pairing is as much the owner's as anything paired.
  const paired = pairing !== null || held + heldDrafts > 0;
  const [settings, setSettings] = useState<LockSettings>(defaultLock);
  const [available, setAvailable] = useState(false);
  const [locked, setLocked] = useState(false);
  const [away, setAway] = useState(false);
  const [ready, setReady] = useState(false);
  const leftAt = useRef<number | null>(null);
  const authenticating = useRef(false);
  const started = useRef(false);

  const unlock = useCallback(async () => {
    if (authenticating.current) return false;
    authenticating.current = true;
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: t('phone.lock.prompt'),
        cancelLabel: t('common.cancel'),
      });
      if (result.success) {
        unsealViewed();
        setLocked(false);
      }
      return result.success;
    } finally {
      authenticating.current = false;
    }
  }, []);

  useEffect(() => {
    // Release builds keep the app out of screenshots and the app switcher.
    native.setSecureScreen(!__DEV__);
    // Copies looked at before the app was stopped.
    void forgetViewed();
  }, []);

  useEffect(() => {
    void (async () => {
      const [saved, screenLock] = await Promise.all([vault.lock().catch(() => defaultLock), hasScreenLock()]);
      setSettings(saved);
      setAvailable(screenLock);
      // Only an app that opens with something kept starts locked: pairing was just done by this person.
      const kept = async () => (await vault.pairing()) ?? (await vault.storeKey());
      if (!started.current && saved.enabled && screenLock && (await kept().catch(() => null))) {
        void sealViewed();
        setLocked(true);
        void unlock();
      }
      started.current = true;
      setReady(true);
    })();
  }, [paired, unlock]);

  const guarding = paired && available && settings.enabled;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      // The unlock screen itself can send the app to the background.
      if (authenticating.current) return;
      if (next === 'background') {
        leftAt.current = Date.now();
        setAway(true);
      } else if (next === 'active') {
        // A screen lock may have been set or removed while away.
        void hasScreenLock().then(setAvailable);
        const since = leftAt.current;
        leftAt.current = null;
        setAway(false);
        const choosing = Date.now() < chooserUntil;
        chooserUntil = 0;
        if (!choosing && since !== null && guarding && Date.now() - since >= settings.afterSeconds * 1000) {
          void sealViewed();
          setLocked(true);
          void unlock();
        }
      }
    });
    return () => subscription.remove();
  }, [guarding, settings.afterSeconds, unlock]);

  const covered = paired && (locked || (away && guarding));

  const value = useMemo<Lock>(
    () => ({
      covered,
      settings,
      available,
      async change(next) {
        if (available && !(await unlock())) return;
        setSettings(next);
        await vault.saveLock(next);
      },
      lockNow() {
        if (!guarding) return;
        void sealViewed();
        setLocked(true);
      },
    }),
    [covered, settings, available, unlock, guarding],
  );

  return (
    <LockContext value={value}>
      {/* Nothing is drawn before it is known whether to lock. */}
      {ready ? children : null}
      {ready && covered && <Cover locked={locked} onUnlock={() => void unlock()} />}
    </LockContext>
  );
}

/** A modal of its own, so that it is above any other that was open. */
function Cover({ locked, onUnlock }: { locked: boolean; onUnlock: () => void }) {
  const { colors } = useTheme();
  return (
    <Modal visible onRequestClose={() => BackHandler.exitApp()}>
      <View style={[styles.fill, styles.content, { justifyContent: 'center', backgroundColor: colors.canvas }]}>
        {locked && (
          <Panel title={t('lock.title')}>
            <Body>{t('phone.lock.intro')}</Body>
            <Button label={t('lock.unlock')} primary onPress={onUnlock} />
          </Panel>
        )}
      </View>
    </Modal>
  );
}

export function useLock(): Lock {
  const lock = use(LockContext);
  if (!lock) throw new Error('LockProvider is missing.');
  return lock;
}
