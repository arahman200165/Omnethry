import { weekDays } from '@omnethry/design';
import { PreferencesValues } from '../core/preferences';

const currencies: Partial<Record<string, string>> = {
  AE: 'AED',
  AR: 'ARS',
  AT: 'EUR',
  AU: 'AUD',
  BD: 'BDT',
  BR: 'BRL',
  CA: 'CAD',
  CH: 'CHF',
  CN: 'CNY',
  DE: 'EUR',
  ES: 'EUR',
  FR: 'EUR',
  GB: 'GBP',
  ID: 'IDR',
  IE: 'EUR',
  IN: 'INR',
  IT: 'EUR',
  JP: 'JPY',
  KR: 'KRW',
  MX: 'MXN',
  MY: 'MYR',
  NL: 'EUR',
  NZ: 'NZD',
  PK: 'PKR',
  PL: 'PLN',
  PT: 'EUR',
  RU: 'RUB',
  SA: 'SAR',
  SE: 'SEK',
  SG: 'SGD',
  TR: 'TRY',
  TW: 'TWD',
  US: 'USD',
  ZA: 'ZAR',
};

/** A first guess for setup, from what the browser already knows. */
export function browserDefaults(timeZones: string[]): PreferencesValues {
  const region = /^[a-z]{2,3}-[A-Z]{2}$/.test(navigator.language) ? navigator.language : 'en-US';
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Monday is 1 and Sunday is 7. Not every browser can say.
  const locale = new Intl.Locale(region) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
  const firstDay = locale.getWeekInfo?.().firstDay ?? 1;
  return {
    language: 'en',
    region,
    timeZone: timeZones.includes(zone) ? zone : 'UTC',
    weekStart: weekDays[firstDay - 1],
    currency: currencies[region.slice(-2)] ?? 'USD',
    theme: 'system',
  };
}
