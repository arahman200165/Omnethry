import { ApiError } from '@omnethry/contracts';
import type { AttachmentInfo } from '@omnethry/contracts/files';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { native } from '../device/native';
import { describe } from '../errors';
import { t } from '../i18n';
import { whileChoosing } from '../device/activity';
import { fetchRecord } from '../records/api';
import { useTheme } from '../theme';
import { Body, Button, Panel, styles } from '../ui';
import { problemKey } from './record-files';
import { size } from './size';
import { fetchCopy, useCopy } from './viewed';

function Picture({ uri, name }: { uri: string; name: string }) {
  const [ratio, setRatio] = useState(1);
  return (
    <Image
      source={{ uri }}
      accessibilityLabel={name}
      resizeMode="contain"
      // Large pictures are decoded at about the size they are shown.
      resizeMethod="resize"
      onLoad={({ nativeEvent: { source } }) => setRatio(source.width / source.height || 1)}
      style={{ width: '100%', aspectRatio: ratio }}
    />
  );
}

function Page({ uri, page, pages, width }: { uri: string; page: number; pages: number; width: number }) {
  const [drawn, setDrawn] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    native.pdfPage(uri, page, width).then(
      (result) => live && setDrawn(result),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [uri, page, width]);

  const label = t('phone.file.page', { page: page + 1, count: pages });
  if (failed) return <Body error>{t('phone.file.noPreview')}</Body>;
  return (
    <View>
      {drawn ? (
        <Image
          source={{ uri: drawn.uri }}
          accessibilityLabel={label}
          style={{ width: '100%', aspectRatio: drawn.width / drawn.height }}
        />
      ) : (
        <Body muted>{t('common.loading')}</Body>
      )}
      <Body muted>{label}</Body>
    </View>
  );
}

/** Leaving the app's keeping: said first what that means. */
function Actions({ file }: { file: AttachmentInfo }) {
  const { link } = useDevice();
  const [asking, setAsking] = useState<'open' | 'save' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const quarantined = file.state === 'quarantined';

  const go = async () => {
    if (!link || !asking) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const uri = await fetchCopy(link, {
        id: file.id,
        variant: 'content',
        name: file.name,
        contentType: file.contentType,
      });
      if (asking === 'open') await native.openWith(uri, file.contentType);
      else if (await whileChoosing(() => native.saveCopy(uri, file.name, file.contentType))) setSaved(true);
      setAsking(null);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {asking ? (
        <>
          <Body>{t(asking === 'open' ? 'phone.file.openWarning' : 'phone.file.saveWarning')}</Body>
          <View style={styles.actions}>
            <Button
              label={t(asking === 'open' ? 'phone.file.openWith' : 'phone.file.saveCopy')}
              primary
              disabled={busy}
              onPress={() => void go()}
            />
            <Button label={t('common.cancel')} onPress={() => setAsking(null)} />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {/* One that failed the checks is not handed to another app to open. */}
          {!quarantined && <Button label={t('phone.file.openWith')} onPress={() => setAsking('open')} />}
          <Button label={t('phone.file.saveCopy')} onPress={() => setAsking('save')} />
        </View>
      )}
      {saved && <Body>{t('phone.file.saved')}</Body>}
      {error ? <Body error>{error}</Body> : null}
    </>
  );
}

function Discard({ file, recordId }: { file: AttachmentInfo; recordId: string }) {
  const { link } = useDevice();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const discard = async () => {
    setBusy(true);
    setError('');
    try {
      await link!.command('attachment.discard', { attachmentId: file.id }, { subjectId: recordId });
      router.back();
    } catch (failure) {
      setError(describe(failure));
      setBusy(false);
    }
  };

  return confirming ? (
    <>
      <Body>{t('file.discardConfirm', { name: file.name })}</Body>
      <View style={styles.actions}>
        <Button label={t('file.discard')} primary disabled={busy} onPress={() => void discard()} />
        <Button label={t('common.cancel')} onPress={() => setConfirming(false)} />
      </View>
      {error ? <Body error>{error}</Body> : null}
    </>
  ) : (
    <Button label={t('file.discard')} onPress={() => setConfirming(true)} />
  );
}

/** One stored file: a picture, or the pages of a PDF, with the ways of taking it elsewhere. */
export function ViewerScreen({ id, recordId }: { id: string; recordId: string }) {
  const { link } = useDevice();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [file, setFile] = useState<AttachmentInfo | null>(null);
  const [error, setError] = useState('');
  const [pages, setPages] = useState<{ uri: string; count: number | null } | null>(null);

  const load = useCallback(() => {
    if (!link) return;
    void fetchRecord(link, recordId).then(
      (record) => {
        const found = record.files?.find((other) => other.id === id);
        setFile(found ?? null);
        setError(found ? '' : t('record.missing'));
      },
      (failure: unknown) =>
        setError(failure instanceof ApiError && failure.status === 404 ? t('record.missing') : describe(failure)),
    );
  }, [link, recordId, id]);
  useFollow(['record'], load);

  const ready = file?.state === 'ready';
  const pdf = file?.contentType === 'application/pdf';
  const copy = useCopy(
    ready ? { id: file.id, variant: 'content', name: file.name, contentType: file.contentType } : null,
  );

  useEffect(() => {
    if (!pdf || !copy.uri) return;
    const uri = copy.uri;
    let live = true;
    native.pdfPageCount(uri).then(
      (count) => live && setPages({ uri, count }),
      // Protected by a password, for one.
      () => live && setPages({ uri, count: null }),
    );
    return () => {
      live = false;
    };
  }, [pdf, copy.uri]);

  const shown = pages && pages.uri === copy.uri ? pages : null;
  // Drawn at the screen's own sharpness would be more than a page needs.
  const pageWidth = Math.round(width * 2);

  const header = (
    <View style={own.header}>
      {error ? (
        <Panel>
          <Body error>{error}</Body>
          <Button label={t('common.retry')} onPress={load} />
        </Panel>
      ) : null}
      {!file && !error && <Body muted>{t('common.loading')}</Body>}
      {file && (
        <Panel title={file.name}>
          <Body muted>{size(Number(file.bytes))}</Body>
          {file.state === 'quarantined' && (
            <>
              <Body>{t('file.state.quarantined')}</Body>
              {file.problem && <Body muted>{t(problemKey(file.problem))}</Body>}
            </>
          )}
          {file.state === 'pending' && <Body muted>{t('file.state.pending')}</Body>}
          {file.state === 'missing' && <Body error>{t('file.state.missing')}</Body>}
          {(ready || file.state === 'quarantined') && <Actions file={file} />}
          {file.state === 'quarantined' && <Discard file={file} recordId={recordId} />}
        </Panel>
      )}
      {ready && !copy.uri && !copy.error && <Body muted>{t('common.loading')}</Body>}
      {copy.error ? <Body error>{describe(copy.error)}</Body> : null}
      {ready && !pdf && copy.uri && <Picture uri={copy.uri} name={file.name} />}
      {shown?.count === null && <Body muted>{t('phone.file.noPreview')}</Body>}
    </View>
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={styles.content}
      data={shown?.count ? Array.from({ length: shown.count }, (_, page) => page) : []}
      keyExtractor={(page) => `${shown!.uri} ${page}`}
      // Only the pages near the screen are drawn.
      initialNumToRender={2}
      windowSize={3}
      ListHeaderComponent={header}
      renderItem={({ item }) => <Page uri={shown!.uri} page={item} pages={shown!.count!} width={pageWidth} />}
    />
  );
}

const own = StyleSheet.create({
  header: { gap: styles.content.gap },
});
