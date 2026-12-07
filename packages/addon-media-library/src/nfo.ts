/**
 * A tolerant reader for the media-center `.nfo` files (`tvshow`, `movie`, `episodedetails`).
 * It is not an XML parser: it reads the handful of top-level fields the library wants, never
 * resolves an entity beyond the five predefined ones and numeric references, never follows a
 * DOCTYPE or an external reference, and refuses a file past {@link NFO_MAX_BYTES}.
 */

export const NFO_MAX_BYTES = 256 * 1024

export type NfoRoot = 'tvshow' | 'movie' | 'episodedetails'

export interface NfoData {
  readonly root: NfoRoot
  readonly title: string | null
  readonly year: number | null
  readonly plot: string | null
  /** `<premiered>`, else `<aired>`, as the file wrote it (a date such as `2024-05-01`). */
  readonly premiered: string | null
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  readonly imdbId: string | null
  readonly season: number | null
  readonly episode: number | null
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

function decode(text: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text)
  if (cdata?.[1] !== undefined) return cdata[1].trim()
  return text
    .replace(
      /&(?:#(\d{1,6})|#x([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{0,31}));/g,
      (_whole, dec, hex, name) => {
        if (typeof name === 'string') return NAMED[name] ?? ''
        const code = typeof dec === 'string' ? Number(dec) : Number.parseInt(String(hex), 16)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
      },
    )
    .trim()
}

interface Tag {
  readonly attrs: string
  readonly body: string
}

/** Every `<name …>body</name>` in document order, found by `indexOf` scans only: linear whatever the input. */
function tagsOf(xml: string, name: string): Tag[] {
  const out: Tag[] = []
  const lower = xml.toLowerCase()
  const open = `<${name}`
  const close = `</${name}>`
  let from = 0
  for (;;) {
    const start = lower.indexOf(open, from)
    if (start === -1) break
    const after = lower.charAt(start + open.length)
    const gt = lower.indexOf('>', start)
    if (gt === -1) break
    if (!(after === '>' || /\s/.test(after)) || lower.charAt(gt - 1) === '/') {
      from = start + open.length
      continue
    }
    const end = lower.indexOf(close, gt + 1)
    // No closing tag after this opening one means none after any later opening one either.
    if (end === -1) break
    out.push({
      attrs: xml.slice(start + open.length, gt),
      body: xml.slice(gt + 1, end),
    })
    from = end + close.length
  }
  return out
}

function textOf(xml: string, name: string): string | null {
  const [first] = tagsOf(xml, name)
  if (first === undefined) return null
  const value = decode(first.body)
  return value === '' ? null : value
}

function intOf(value: string | null): number | null {
  if (value === null || !/^\d{1,9}$/.test(value)) return null
  return Number(value)
}

function attrOf(attrs: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  return match === null ? null : (match[1] ?? match[2] ?? null)
}

/** The ids the file names, by `uniqueid type=`, with the older `<tvdbid>` / `<imdbid>` tags as a fallback. */
function idsOf(xml: string): Pick<NfoData, 'tvdbId' | 'tmdbId' | 'imdbId'> {
  let tvdbId: number | null = null
  let tmdbId: number | null = null
  let imdbId: string | null = null
  for (const tag of tagsOf(xml, 'uniqueid')) {
    const type = attrOf(tag.attrs, 'type')?.toLowerCase()
    const value = decode(tag.body)
    if (type === 'tvdb') tvdbId ??= intOf(value)
    else if (type === 'tmdb') tmdbId ??= intOf(value)
    else if (type === 'imdb' && /^tt\d{1,12}$/.test(value)) imdbId ??= value
  }
  tvdbId ??= intOf(textOf(xml, 'tvdbid'))
  tmdbId ??= intOf(textOf(xml, 'tmdbid'))
  const legacyImdb = textOf(xml, 'imdbid') ?? textOf(xml, 'imdb_id')
  if (imdbId === null && legacyImdb !== null && /^tt\d{1,12}$/.test(legacyImdb)) {
    imdbId = legacyImdb
  }
  return { tvdbId, tmdbId, imdbId }
}

/** Remove every `open…close` block (an unterminated one to the end), by `indexOf` scans: linear. */
function stripBlocks(text: string, open: string, close: string): string {
  const lower = text.toLowerCase()
  let out = ''
  let from = 0
  for (;;) {
    const start = lower.indexOf(open, from)
    if (start === -1) return out + text.slice(from)
    out += text.slice(from, start)
    const end = lower.indexOf(close, start + open.length)
    if (end === -1) return out
    from = end + close.length
  }
}

/** `null` when the text is not one of the three documents, or is over the cap. */
export function parseNfo(source: string): NfoData | null {
  if (source.length > NFO_MAX_BYTES) return null
  const xml = stripBlocks(stripBlocks(source, '<!--', '-->'), '<!doctype', '>')
  const root = /<(tvshow|movie|episodedetails)[\s>]/i.exec(xml)?.[1]?.toLowerCase()
  if (root !== 'tvshow' && root !== 'movie' && root !== 'episodedetails') return null
  const premiered = textOf(xml, 'premiered') ?? textOf(xml, 'aired')
  const year =
    intOf(textOf(xml, 'year')) ??
    (premiered === null ? null : intOf(/^(\d{4})/.exec(premiered)?.[1] ?? null))
  return {
    root,
    title: textOf(xml, 'title'),
    year,
    plot: textOf(xml, 'plot'),
    premiered,
    ...idsOf(xml),
    season: intOf(textOf(xml, 'season')),
    episode: intOf(textOf(xml, 'episode')),
  }
}
