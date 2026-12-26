import { PreferencesValues } from '../core/preferences';

export const weekDays: PreferencesValues['weekStart'][] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

/** Common choices. The host accepts any specific region, so the current one is added if missing. */
const regions = [
  'ar-AE',
  'ar-SA',
  'bn-BD',
  'de-AT',
  'de-CH',
  'de-DE',
  'en-AE',
  'en-AU',
  'en-CA',
  'en-GB',
  'en-IE',
  'en-IN',
  'en-NZ',
  'en-PK',
  'en-SG',
  'en-US',
  'en-ZA',
  'es-AR',
  'es-ES',
  'es-MX',
  'fr-CA',
  'fr-FR',
  'hi-IN',
  'id-ID',
  'it-IT',
  'ja-JP',
  'ko-KR',
  'ms-MY',
  'nl-NL',
  'pl-PL',
  'pt-BR',
  'pt-PT',
  'ru-RU',
  'sv-SE',
  'tr-TR',
  'ur-PK',
  'zh-CN',
  'zh-TW',
];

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

export function regionChoices(current: string): { value: string; label: string }[] {
  const names = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' });
  return [...new Set([...regions, current])]
    .map((value) => ({ value, label: names.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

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
