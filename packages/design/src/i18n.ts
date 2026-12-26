import { IntlMessageFormat } from 'intl-messageformat';
import en from './locales/en.json';

export type MessageKey = keyof typeof en;
export type MessageValues = Record<string, string | number>;

/** Every locale must provide every key. */
const catalogs = { en } satisfies Record<string, Record<MessageKey, string>>;
export type Locale = keyof typeof catalogs;

/** For keys built from what the host sent, which may be newer than this client. */
export const isMessageKey = (key: string): key is MessageKey => Object.hasOwn(en, key);

/** ICU message formatting, shared so both clients word things identically. */
export function createTranslator(locale: Locale = 'en') {
  const cache = new Map<MessageKey, IntlMessageFormat>();
  return (key: MessageKey, values?: MessageValues): string => {
    let message = cache.get(key);
    if (!message) {
      message = new IntlMessageFormat(catalogs[locale][key], locale);
      cache.set(key, message);
    }
    return String(message.format(values));
  };
}
