export const weekDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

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

export function regionChoices(current: string): { value: string; label: string }[] {
  // Android's JavaScript engine cannot name languages, so there the code stands for itself.
  const names =
    typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' })
      : null;
  return [...new Set([...regions, current])]
    .map((value) => ({ value, label: names?.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
