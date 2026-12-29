import { useRouter } from 'expo-router';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { t } from '../i18n';
import { tagsForNew, useLens } from '../records/lens';
import { useChange } from '../records/use-change';
import { Body, Button, Choice } from '../ui';
import { noteSessions } from './sessions';

/** Starts a note. It is created on the computer as soon as something is typed, so it needs one. */
export function NewNoteButton({ onStarted, asChoice }: { onStarted?: () => void; asChoice?: boolean }) {
  const { link, host } = useDevice();
  const router = useRouter();
  const { lens } = useLens();
  const { busy, error, run } = useChange();
  const offline = host !== 'ready' && host !== 'checking';

  const start = () =>
    void run(async () => {
      const tags = await tagsForNew(link!, lens);
      const id = native.randomUuid();
      noteSessions.begin(link!, id, tags);
      onStarted?.();
      router.push({ pathname: '/record/[id]', params: { id } });
    });

  return (
    <>
      {asChoice ? (
        <Choice label={t('note.new')} hue="amber" disabled={offline || busy || !link} onPress={start} />
      ) : (
        <Button label={t('note.new')} disabled={offline || busy || !link} onPress={start} />
      )}
      {offline && <Body muted>{t('note.needsConnection')}</Body>}
      {error ? <Body error>{error}</Body> : null}
    </>
  );
}
