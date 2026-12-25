/**
 * What an age rating says in years. The metadata source answers a rating as the text its country's
 * board writes ("PG-13", "VM14", "12A", "A"), and the same letter means different ages in different
 * countries, so a text is read in its own country first.
 */

/** Years of age by the text of the rating, as {@link normalized} writes it. */
type CertificationTable = Readonly<Record<string, number>>

/** Ratings that say the title was never judged: known, and not an age. */
const UNRATED: ReadonlySet<string> = new Set(['', 'NR', 'UR', 'NOTRATED', 'UNRATED', 'E', 'EXEMPT'])

/** Per country (ISO 3166-1 alpha-2), film and television together. Plain numbers are read without it. */
const BY_COUNTRY: Readonly<Record<string, CertificationTable>> = {
  US: {
    G: 0,
    PG: 10,
    'PG-13': 13,
    R: 17,
    'NC-17': 18,
    'TV-Y': 0,
    'TV-Y7': 7,
    'TV-G': 0,
    'TV-PG': 10,
    'TV-14': 14,
    'TV-MA': 17,
  },
  GB: { U: 0, PG: 8, '12A': 12, R18: 18 },
  IE: { G: 0, PG: 8, '12A': 12, '15A': 15, '16': 16, '18': 18 },
  IT: { T: 0, BA: 10, VM12: 12, VM14: 14, VM16: 16, VM18: 18 },
  FR: { U: 0, TP: 0 },
  ES: { A: 0, I: 0, 'A/I': 0, AI: 0, APTA: 0, TP: 0, INFANTIL: 0, X: 18 },
  PT: {
    T: 0,
    PÚBLICOS: 0,
    'M/3': 3,
    'M/4': 4,
    'M/6': 6,
    'M/12': 12,
    'M/14': 14,
    'M/16': 16,
    'M/18': 18,
    P: 18,
  },
  NL: { AL: 0 },
  BE: { AL: 0, KT: 0, 'KT/EA': 0, KNT: 16, 'KNT/ENA': 16 },
  DK: { A: 0 },
  NO: { A: 0 },
  SE: { BTL: 0 },
  FI: {
    S: 0,
    T: 0,
    'K-7': 7,
    'K-12': 12,
    'K-16': 16,
    'K-18': 18,
    K7: 7,
    K12: 12,
    K16: 16,
    K18: 18,
  },
  AT: { AA: 0 },
  CZ: { U: 0 },
  SK: { U: 0 },
  HU: { KN: 0, X: 18 },
  GR: { K: 0, 'K-12': 12, 'K-15': 15, 'K-18': 18, K12: 12, K15: 15, K18: 18 },
  BR: { L: 0, AL: 0, A10: 10, A12: 12, A14: 14, A16: 16, A18: 18 },
  MX: { AA: 0, A: 0, B: 12, 'B-15': 15, B15: 15, C: 18, D: 18 },
  CA: { C: 0, C8: 8, G: 0, PG: 10, '14A': 14, '18A': 18, R: 18, A: 18 },
  AU: { P: 0, C: 5, G: 0, PG: 10, M: 15, 'MA15+': 15, 'AV15+': 15, 'R18+': 18, 'X18+': 18 },
  NZ: {
    G: 0,
    PG: 10,
    M: 16,
    R13: 13,
    RP13: 13,
    R15: 15,
    R16: 16,
    RP16: 16,
    R18: 18,
    RP18: 18,
    R: 18,
  },
  JP: { G: 0, PG12: 12, 'PG-12': 12, 'R15+': 15, 'R18+': 18 },
  KR: { ALL: 0, RESTRICTEDSCREENING: 18 },
  IN: {
    U: 0,
    UA: 12,
    'U/A': 12,
    'UA7+': 7,
    'U/A7+': 7,
    'UA13+': 13,
    'U/A13+': 13,
    'UA16+': 16,
    'U/A16+': 16,
    A: 18,
    S: 18,
  },
  SG: { G: 0, PG: 10, PG13: 13, NC16: 16, M18: 18, R21: 21 },
  PH: { G: 0, PG: 10, SPG: 13, 'R-13': 13, 'R-16': 16, 'R-18': 18 },
}

/** Read wherever nothing better is known: the text itself says how old. */
const FSK = /^FSK(\d{1,2})$/
const STATED_AGE = /^[-+]?(\d{1,2})\+?$/
const OLDEST_STATED = 21

/** `ma 15+` and `MA15+` are one rating. */
function normalized(certification: string): string {
  return certification.replace(/\s+/g, '').toUpperCase()
}

function statedAge(text: string): number | null {
  const digits = (FSK.exec(text) ?? STATED_AGE.exec(text))?.[1]
  if (digits === undefined) return null
  const age = Number(digits)
  return age <= OLDEST_STATED ? age : null
}

/** The strictest age any country gives this text; `null` when none uses it. */
function strictestAge(text: string): number | null {
  let strictest: number | null = null
  for (const table of Object.values(BY_COUNTRY)) {
    const age = Object.hasOwn(table, text) ? table[text] : undefined
    if (age !== undefined && (strictest === null || age > strictest)) strictest = age
  }
  return strictest
}

export type CertificationReading =
  | { readonly kind: 'age'; readonly age: number }
  /** The source says the title was not rated, or says nothing. */
  | { readonly kind: 'unrated' }
  /** A text no table here holds: it is treated as not rated, never as "for everyone". */
  | { readonly kind: 'unknown' }

/**
 * The age `certification` stands for. `country` is whose board wrote it; without it (a title stored
 * before the country was kept) a text several countries use has the strictest of their ages.
 */
export function readCertification(
  certification: string | null | undefined,
  country: string | null | undefined,
): CertificationReading {
  const text = normalized(certification ?? '')
  const table = country == null ? undefined : BY_COUNTRY[country.toUpperCase()]
  const own = table !== undefined && Object.hasOwn(table, text) ? table[text] : undefined
  if (own !== undefined) return { kind: 'age', age: own }
  if (UNRATED.has(text)) return { kind: 'unrated' }
  const age = statedAge(text) ?? strictestAge(text)
  return age === null ? { kind: 'unknown' } : { kind: 'age', age }
}
