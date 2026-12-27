import type { MessageKey } from '@omnethry/design';
import { useState } from 'react';
import { View } from 'react-native';
import type { StagedFile } from '../device/native';
import { describe } from '../errors';
import { t } from '../i18n';
import { Body, Button, Checkbox, styles } from '../ui';
import { drop, pickFiles, takePhoto, type Chosen } from './choose';
import { size } from './size';

/** The files about to be attached, and the ways of adding more. */
export function Attacher({
  files,
  onChange,
  removeLocation,
  onRemoveLocation,
  refused: already = [],
  held = 0,
  disabled,
}: {
  files: StagedFile[];
  onChange: (change: (files: StagedFile[]) => StagedFile[]) => void;
  removeLocation: boolean;
  onRemoveLocation: (remove: boolean) => void;
  /** Refusals from before these buttons were shown, as for a share. */
  refused?: MessageKey[];
  /** Files the record holds already. */
  held?: number;
  disabled?: boolean;
}) {
  const [refused, setRefused] = useState<MessageKey[]>(already);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async (choose: (already: number) => Promise<Chosen>) => {
    setBusy(true);
    setError('');
    try {
      const chosen = await choose(held + files.length);
      setRefused(chosen.refused);
      onChange((old) => [...old, ...chosen.files]);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.field}>
      <View style={styles.actions}>
        <Button label={t('phone.file.takePhoto')} disabled={busy || disabled} onPress={() => void add(takePhoto)} />
        <Button label={t('file.add')} disabled={busy || disabled} onPress={() => void add(pickFiles)} />
      </View>
      {refused.map((reason) => (
        <Body key={reason} error>
          {t(reason)}
        </Body>
      ))}
      {error ? <Body error>{error}</Body> : null}
      {files.map((file) => (
        <View key={file.id} style={styles.field}>
          <Body>{`${file.name} · ${size(file.bytes)}`}</Body>
          <Button
            label={t('file.remove')}
            accessibilityLabel={t('file.unchoose', { name: file.name })}
            disabled={disabled}
            onPress={() => {
              void drop([file]);
              onChange((old) => old.filter((other) => other.id !== file.id));
            }}
          />
        </View>
      ))}
      {files.some((file) => file.contentType !== 'application/pdf') && (
        <Checkbox label={t('file.removeLocation')} checked={removeLocation} onChange={onRemoveLocation} />
      )}
    </View>
  );
}
