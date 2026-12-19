import type { i18n } from 'i18next';
const codes: Record<string, string> = {
  fra: 'fr',
  fre: 'fr',
  eng: 'en',
  jpn: 'ja',
  deu: 'de',
  ger: 'de',
  spa: 'es',
  ita: 'it',
  por: 'pt',
  zho: 'zh',
  chi: 'zh',
  kor: 'ko',
  rus: 'ru',
  nld: 'nl',
  dut: 'nl',
};
export function languageName(
  code: string | null | undefined,
  text: i18n,
): string {
  if (!code || code === 'und') return text.t('extraction:unknown');
  try {
    return (
      new Intl.DisplayNames([text.language], { type: 'language' }).of(
        codes[code] ?? code,
      ) ?? code
    );
  } catch {
    return code;
  }
}
