import { createContext, use } from 'react';
import { t } from '../i18n';
import { IconButton } from '../ui';

/** Opens "Add or plan" from anywhere under the tabs. */
export const ComposerContext = createContext<(() => void) | null>(null);

export function AddButton() {
  const add = use(ComposerContext);
  return add ? <IconButton icon="plan" label={t('add.open')} onPress={add} /> : null;
}
