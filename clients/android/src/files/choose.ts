/** Brings files into the app: picked, photographed or shared, each kept encrypted until it is sent. */
import type { MessageKey } from '@omnethry/design';
import { maximumFiles } from '@omnethry/contracts/files';
import { PermissionsAndroid } from 'react-native';
import { native, type StagedFile } from '../device/native';
import { store } from '../device/store';
import { vault } from '../device/vault';
import { t } from '../i18n';
import { whileChoosing } from '../device/activity';
import { fileSettings } from './settings';

export interface Chosen {
  files: StagedFile[];
  /** Why some were left out, each reason once. */
  refused: MessageKey[];
}

const reasons: Partial<Record<string, MessageKey>> = {
  'file.too_large': 'phone.file.refused.tooLarge',
  'file.empty': 'phone.file.refused.empty',
  'file.type_unsupported': 'phone.file.refused.type',
};

async function storeKey(): Promise<string> {
  // Opening the store is what makes its key.
  await store.use(async () => undefined, undefined);
  const key = await vault.storeKey();
  if (!key) throw new Error('store.missing');
  return key;
}

/** Stages what the addresses point to, up to what one record can still hold. */
export async function stage(uris: string[], already = 0): Promise<Chosen> {
  const files: StagedFile[] = [];
  const refused = new Set<MessageKey>();
  if (!uris.length) return { files, refused: [] };

  const key = await storeKey();
  for (const uri of uris) {
    if (already + files.length >= maximumFiles) {
      refused.add('file.refused.tooMany');
      break;
    }
    try {
      files.push(await native.stageFile(uri, key));
    } catch (error) {
      refused.add(reasons[(error as { code?: string }).code ?? ''] ?? 'phone.file.refused.unreadable');
    }
  }
  // So that the upload's notification can be seen. The upload goes on if it is refused.
  if (files.length) void PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS').catch(() => undefined);
  return { files, refused: [...refused] };
}

export const pickFiles = async (already: number): Promise<Chosen> =>
  stage(await whileChoosing(() => native.pickFiles()), already);

/** Rejects with `camera_denied`. */
export async function takePhoto(already: number): Promise<Chosen> {
  const { camera } = await fileSettings.read();
  const uri = await whileChoosing(() =>
    native.takePhoto(camera === 'system', t('phone.file.takePhoto'), t('common.cancel')),
  );
  return stage(uri ? [uri] : [], already);
}

/** The files as they will be declared: without where their pictures were taken, if so asked. */
export async function prepare(files: StagedFile[], removeLocation: boolean): Promise<StagedFile[]> {
  if (!removeLocation || !files.length) return files;
  const key = await storeKey();
  const prepared: StagedFile[] = [];
  for (const file of files) prepared.push({ ...file, ...(await native.removeLocation(file.id, key)) });
  return prepared;
}

export async function drop(files: StagedFile[]): Promise<void> {
  await Promise.all(files.map((file) => native.removeStaged(file.id).catch(() => undefined)));
}
