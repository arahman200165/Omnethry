import { translate } from './i18n';

export { cardHue, minutesOf, rowHue } from '@omnethry/design';

const quarters = ['', '¼', '½', '¾'];

/** An estimate in few characters, such as "3¾ h", for a narrow column. */
export function shortHours(minutes: number, minutesUnder = 45): string {
  if (minutes < minutesUnder) return translate('estimate.minutes', { minutes });
  const count = Math.round(minutes / 15);
  const whole = Math.floor(count / 4);
  return translate('today.hoursShort', { hours: `${whole || ''}${quarters[count % 4]}` });
}
