/**
 * Whether a model that declares its languages serves the one a call asks for (planning#1520).
 *
 * Matched on the PRIMARY subtag, both ways: a model declaring `de` serves `de-DE`, and one declaring
 * `de-DE` serves `de` and `de-AT`. A region is a spelling and a vocabulary; a model that writes one
 * German writes the other well enough, and refusing would leave a phone set to a regional language
 * without a language the model has.
 *
 * The one exception is the SCRIPT: `zh-Hans` does not serve `zh-Hant`. A different script is a
 * different written language to the reader. A Chinese tag that names a region and no script is
 * read with the script that region writes, so `zh-TW` is not served by a model declaring `zh-Hans`.
 */
interface LanguageTag {
  readonly primary: string
  /** Lower case; `null` = the tag does not say and nothing implies it. */
  readonly script: string | null
}

const TRADITIONAL_REGIONS: ReadonlySet<string> = new Set(['tw', 'hk', 'mo'])
const SIMPLIFIED_REGIONS: ReadonlySet<string> = new Set(['cn', 'sg', 'my'])

function parseTag(tag: string): LanguageTag | null {
  const subtags = tag.toLowerCase().split('-')
  const primary = subtags[0]
  if (primary === undefined || !/^[a-z]{2,3}$/.test(primary)) return null
  const rest = subtags.slice(1)
  const script = rest.find((subtag) => /^[a-z]{4}$/.test(subtag)) ?? null
  if (script !== null || primary !== 'zh') return { primary, script }
  const region = rest.find((subtag) => /^[a-z]{2}$/.test(subtag))
  if (region !== undefined && TRADITIONAL_REGIONS.has(region)) return { primary, script: 'hant' }
  if (region !== undefined && SIMPLIFIED_REGIONS.has(region)) return { primary, script: 'hans' }
  return { primary, script: null }
}

/** Whether one declared tag serves the asked one. A tag that does not parse serves nothing. */
export function languageServes(declared: string, asked: string): boolean {
  const have = parseTag(declared)
  const want = parseTag(asked)
  if (have === null || want === null) return false
  if (have.primary !== want.primary) return false
  return have.script === null || want.script === null || have.script === want.script
}

/**
 * The first asked language the model does not serve, or `null` when all are served.
 * `declared === null` is a model that declares none: every language is tried.
 */
export function firstUnsupportedLanguage(
  declared: readonly string[] | null,
  asked: readonly string[],
): string | null {
  if (declared === null) return null
  return asked.find((tag) => !declared.some((have) => languageServes(have, tag))) ?? null
}
