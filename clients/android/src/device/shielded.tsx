import type { ComponentType } from 'react';
import { useDevice } from './context';

/**
 * A screen that is drawn afresh once restricted records have been hidden, so that nothing it had
 * read of them stays in it.
 */
export function shielded<P extends object>(Screen: ComponentType<P>) {
  return function Shielded(props: P) {
    const { drawing } = useDevice();
    return drawing === null ? null : <Screen key={drawing} {...props} />;
  };
}
