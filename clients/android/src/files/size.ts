import { sizeParts } from '@omnethry/contracts/files';
import { t } from '../i18n';

export function size(bytes: number): string {
  const { unit, value } = sizeParts(bytes);
  return t(`file.size.${unit}`, { value });
}
