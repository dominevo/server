/**
 * Search and read over the docs index. Pure: the caller resolves the index
 * (live or bundled) and passes it in with its source.
 */
import type { DocsIndex, DocsPage } from './schema.js'
import type { DocsSource } from './provider.js'

export const SEARCH_DEFAULT_LIMIT = 8
export const SEARCH_MAX_LIMIT = 20
/** A `docs_read` of a whole page is cut here; ask for a heading to read the rest. */
export const READ_MAX_CHARS = 24_000
const SNIPPET_RADIUS = 110

const W_TITLE = 10
const W_SLUG = 6
const W_HEADING = 5
const W_DESCRIPTION = 3
const W_BODY = 1
const BODY_HITS_CAP = 4

export interface DocsHit {
  readonly slug: string
  readonly url: string
  readonly title: string
  readonly description: string
  /** The best-matching section, empty when the page matched as a whole. */
  readonly section: string
  readonly snippet: string
  readonly score: number
}

export interface DocsSearchResult {
  readonly status: 'ok'
  readonly source: DocsSource
  readonly note: string | null
  readonly query: string
  readonly bodyIndexed: boolean
  readonly hits: readonly DocsHit[]
}

export interface DocsSearchInput {
  readonly index: DocsIndex
  readonly source: DocsSource
  readonly note: string | null
  readonly query: string
  readonly limit?: number
}

export function tokenize(query: string): string[] {
  const seen = new Set<string>()
  for (const t of query.toLowerCase().split(/[^a-z0-9]+/)) {
    if (t.length >= 2) seen.add(t)
  }
  return [...seen]
}

function countOf(haystack: string, token: string): number {
  if (haystack === '') return 0
  const lower = haystack.toLowerCase()
  let n = 0
  let at = lower.indexOf(token)
  while (at !== -1) {
    n += 1
    at = lower.indexOf(token, at + token.length)
  }
  return n
}

function snippetOf(text: string, tokens: readonly string[]): string {
  const lower = text.toLowerCase()
  const first = tokens
    .map((t) => lower.indexOf(t))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b)[0]
  if (first === undefined)
    return text
      .slice(0, SNIPPET_RADIUS * 2)
      .replace(/\s+/g, ' ')
      .trim()
  const from = Math.max(0, first - SNIPPET_RADIUS)
  return text
    .slice(from, first + SNIPPET_RADIUS)
    .replace(/\s+/g, ' ')
    .trim()
}

interface PageScore {
  readonly score: number
  readonly section: string
  readonly snippet: string
}

function scorePage(page: DocsPage, tokens: readonly string[]): PageScore {
  let score = 0
  let bestSection = ''
  let bestSectionScore = 0
  let bestSnippet = ''
  for (const t of tokens) {
    if (page.title.toLowerCase().includes(t)) score += W_TITLE
    if (page.slug.toLowerCase().includes(t)) score += W_SLUG
    if (page.description.toLowerCase().includes(t)) score += W_DESCRIPTION
  }
  for (const section of page.sections) {
    let s = 0
    for (const t of tokens) {
      if (section.heading.toLowerCase().includes(t)) s += W_HEADING
      s += Math.min(countOf(section.text ?? '', t), BODY_HITS_CAP) * W_BODY
    }
    score += s
    if (s > bestSectionScore) {
      bestSectionScore = s
      bestSection = section.heading
      bestSnippet = snippetOf(section.text ?? '', tokens)
    }
  }
  if (page.sections.length === 0) {
    for (const heading of page.headings) {
      for (const t of tokens) if (heading.toLowerCase().includes(t)) score += W_HEADING
    }
  }
  return { score, section: bestSection, snippet: bestSnippet }
}

export function searchDocs(input: DocsSearchInput): DocsSearchResult {
  const tokens = tokenize(input.query)
  const limit = Math.min(input.limit ?? SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT)
  const hits: DocsHit[] = []
  for (const page of input.index.pages) {
    const { score, section, snippet } = scorePage(page, tokens)
    if (score <= 0) continue
    hits.push({
      slug: page.slug,
      url: page.url,
      title: page.title,
      description: page.description,
      section,
      snippet: snippet === '' ? page.description : snippet,
      score,
    })
  }
  hits.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
  return {
    status: 'ok',
    source: input.source,
    note: input.note,
    query: input.query,
    bodyIndexed: input.index.pages.some((p) => p.sections.some((s) => s.text !== undefined)),
    hits: hits.slice(0, limit),
  }
}

export interface DocsReadInput {
  readonly index: DocsIndex
  readonly source: DocsSource
  readonly note: string | null
  readonly slug: string
  readonly heading?: string
}

export interface DocsReadOk {
  readonly status: 'ok'
  readonly source: DocsSource
  readonly note: string | null
  readonly url: string
  readonly title: string
  readonly description: string
  readonly headings: readonly string[]
  readonly sections: readonly { readonly heading: string; readonly text: string }[]
  readonly truncated: boolean
  /** Said when the body is not here: the bundled index holds outlines only. */
  readonly bodyNote: string | null
}

export interface DocsReadMissing {
  readonly status: 'not-found'
  readonly source: DocsSource
  readonly note: string | null
  readonly reason: string
  readonly suggestions: readonly string[]
}

export type DocsReadResult = DocsReadOk | DocsReadMissing

/** `network`, `/docs/network`, `https://dominevo.app/docs/network#x` all name one page. */
export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/?docs\/?/, '')
    .replace(/^\/+|\/+$/g, '')
}

export function readDocs(input: DocsReadInput): DocsReadResult {
  const slug = normalizeSlug(input.slug)
  const page = input.index.pages.find((p) => p.slug === slug)
  if (page === undefined) {
    const tokens = tokenize(slug)
    const suggestions = input.index.pages
      .filter((p) => tokens.some((t) => p.slug.includes(t)))
      .slice(0, 5)
      .map((p) => p.slug)
    return {
      status: 'not-found',
      source: input.source,
      note: input.note,
      reason: `no docs page "${slug}"; use docs_search to find the slug`,
      suggestions,
    }
  }
  const hasBody = page.sections.some((s) => s.text !== undefined)
  const wanted = input.heading?.trim().toLowerCase()
  const named = wanted !== undefined && wanted !== ''
  const exact = named ? page.sections.filter((s) => s.heading.toLowerCase() === wanted) : []
  const partial = named ? page.sections.filter((s) => s.heading.toLowerCase().includes(wanted)) : []
  const matched = exact.length > 0 ? exact : partial
  // A name no heading carries (a step title, an anchor the page never defined) is not a reason to
  // answer with nothing: the page itself is what was asked for.
  const noHeading = named && matched.length === 0
  const chosen = named && !noHeading ? matched : page.sections
  let budget = READ_MAX_CHARS
  let truncated = false
  const sections: { heading: string; text: string }[] = []
  for (const s of chosen) {
    const text = s.text ?? ''
    if (text.length > budget) {
      sections.push({ heading: s.heading, text: text.slice(0, budget) })
      truncated = true
      break
    }
    budget -= text.length
    sections.push({ heading: s.heading, text })
  }
  return {
    status: 'ok',
    source: input.source,
    note: input.note,
    url: page.url,
    title: page.title,
    description: page.description,
    headings: page.headings,
    sections,
    truncated,
    bodyNote: hasBody
      ? noHeading
        ? `no heading matching "${input.heading ?? ''}"; the whole page is returned and its headings are listed`
        : null
      : `the page text needs the live docs index (${input.note ?? 'the live read has not answered'}); the outline and the url are here`,
  }
}
