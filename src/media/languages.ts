/** Language codes inside films: three letters (ISO 639-2, both spellings) or BCP 47. Out: BCP 47, or undefined. */
const TWO_LETTERS: Record<string, string> = {
  ara: 'ar', bul: 'bg', ben: 'bn', cat: 'ca', ces: 'cs', cze: 'cs', dan: 'da', deu: 'de', ger: 'de', ell: 'el', gre: 'el',
  eng: 'en', spa: 'es', est: 'et', fas: 'fa', per: 'fa', fin: 'fi', fra: 'fr', fre: 'fr', heb: 'he', hin: 'hi', hrv: 'hr',
  hun: 'hu', ind: 'id', ita: 'it', jpn: 'ja', kor: 'ko', lit: 'lt', lav: 'lv', msa: 'ms', may: 'ms', nld: 'nl', dut: 'nl',
  nor: 'no', nob: 'nb', pol: 'pl', por: 'pt', ron: 'ro', rum: 'ro', rus: 'ru', slk: 'sk', slo: 'sk', slv: 'sl', srp: 'sr',
  swe: 'sv', tam: 'ta', tel: 'te', tha: 'th', tur: 'tr', ukr: 'uk', urd: 'ur', vie: 'vi', zho: 'zh', chi: 'zh',
};

export function languageTag(code: string | undefined): string | undefined {
  const clean = code?.replace(/\0/g, '').trim();
  if (!clean || /^(und|mis|mul|zxx)$/i.test(clean) || !/^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(clean)) return undefined;
  const [first, ...rest] = clean.replace(/_/g, '-').split('-');
  const base = first!.toLowerCase();
  return [TWO_LETTERS[base] ?? base, ...rest].join('-');
}

/** "Family film.en.srt", "Family film.pt-BR.srt", "Family film_eng.srt" → the language in the name. */
export function languageInName(name: string): string | undefined {
  const match = /[._ -]([a-z]{2,3})(?:-([A-Za-z]{2,4}))?(?:[._ -](?:forced|sdh|cc|hi))?\.[a-z]{3}$/i.exec(name);
  if (!match) return undefined;
  const base = match[1]!.toLowerCase();
  const known = TWO_LETTERS[base] ?? (Object.values(TWO_LETTERS).includes(base) ? base : undefined);
  return known && (match[2] ? `${known}-${match[2]}` : known);
}
