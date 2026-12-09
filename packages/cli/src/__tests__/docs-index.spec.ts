import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DOCS_LIVE_FAILURE_TTL_MS,
  DOCS_LIVE_TTL_MS,
  DOCS_SNAPSHOT_MAX_BYTES,
  bundledDocsIndex,
  createDocsIndexProvider,
} from '../docs-index/provider.js'
import { readDocs, searchDocs } from '../docs-index/search.js'
import { bundledManifest } from '../onboarding/manifest.js'
import type { DocsIndex } from '../docs-index/schema.js'
import type { FetchFn } from '../mcp/context.js'

const fixture: DocsIndex = {
  version: 1,
  baseUrl: 'https://dominevo.app',
  pages: [
    {
      slug: 'network',
      url: 'https://dominevo.app/docs/network',
      title: 'How networking works',
      description: 'The addresses your hub has and what each one is for.',
      headings: ['Your hub addresses', 'When the hub cannot see its own address'],
      sections: [
        { heading: '', text: 'Intro to networking.' },
        {
          heading: 'Your hub addresses',
          text: 'Four roles: app connections, public endpoint, internal.',
        },
        {
          heading: 'When the hub cannot see its own address',
          text: 'Docker bridge networking: the hub sees only a container address. Add a custom address and tick its roles.',
        },
      ],
    },
    {
      slug: 'recording/retention',
      url: 'https://dominevo.app/docs/recording/retention',
      title: 'Retention',
      description: 'How long recordings are kept.',
      headings: ['Disk full'],
      sections: [
        { heading: 'Disk full', text: 'Oldest footage goes first. Docker volumes matter.' },
      ],
    },
    {
      slug: 'faq',
      url: 'https://dominevo.app/docs/faq',
      title: 'Questions',
      description: 'Short answers.',
      headings: ['Misc'],
      sections: [
        { heading: 'Misc', text: 'networking networking networking networking networking' },
      ],
    },
  ],
}

function serving(body: unknown, status = 200): { fetch: FetchFn; calls: () => number } {
  let calls = 0
  return {
    calls: () => calls,
    fetch: async () => {
      calls += 1
      return new Response(JSON.stringify(body), { status })
    },
  }
}

describe('docs index provider', () => {
  it('answers live when the site serves a readable index', async () => {
    const got = await createDocsIndexProvider({ fetch: serving(fixture).fetch, live: true })()
    expect(got).toMatchObject({ source: 'live', note: null })
    expect(got.index.pages).toHaveLength(3)
  })

  it('falls back to the bundled outline with the reason: down, malformed, unreachable, off', async () => {
    const marker: DocsIndex = {
      ...fixture,
      pages: [{ ...fixture.pages[0]!, slug: 'bundled-marker' }],
    }
    const options = { live: true, bundled: marker } as const
    const down = serving({}, 503)
    const got = await createDocsIndexProvider({ ...options, fetch: down.fetch })()
    expect(down.calls()).toBe(1)
    expect(got).toMatchObject({ source: 'bundled', note: 'the docs site answered 503' })
    expect(got.index.pages[0]?.slug).toBe('bundled-marker')
    const malformed = serving({ pages: 1 })
    const bad = await createDocsIndexProvider({ ...options, fetch: malformed.fetch })()
    expect(malformed.calls()).toBe(1)
    expect(bad.note).toMatch(/cannot read/)
    let attempts = 0
    const unreachable: FetchFn = async () => {
      attempts += 1
      throw new TypeError('x')
    }
    const gone = await createDocsIndexProvider({ ...options, fetch: unreachable })()
    expect(attempts).toBe(1)
    expect(gone).toMatchObject({
      source: 'bundled',
      note: expect.stringMatching(/could not be reached/),
    })
    const live = serving(fixture)
    const off = await createDocsIndexProvider({ ...options, fetch: live.fetch, live: false })()
    expect(live.calls()).toBe(0)
    expect(off).toMatchObject({ source: 'bundled', note: expect.stringMatching(/--no-docs-fetch/) })
    const ok = await createDocsIndexProvider({ ...options, fetch: live.fetch })()
    expect(live.calls()).toBe(1)
    expect(ok.index.pages.map((p) => p.slug)).not.toContain('bundled-marker')
  })

  it('reads the site once per TTL, and a failure is remembered for the shorter one', async () => {
    let t = 0
    const site = serving(fixture)
    const provider = createDocsIndexProvider({ fetch: site.fetch, live: true, now: () => t })
    await provider()
    await provider()
    expect(site.calls()).toBe(1)
    t = DOCS_LIVE_TTL_MS
    await provider()
    expect(site.calls()).toBe(2)
    const dead = serving({}, 500)
    let u = 0
    const failing = createDocsIndexProvider({ fetch: dead.fetch, live: true, now: () => u })
    await failing()
    await failing()
    expect(dead.calls()).toBe(1)
    u = DOCS_LIVE_FAILURE_TTL_MS
    await failing()
    expect(dead.calls()).toBe(2)
  })

  it('bundles an outline under the size cap, with the network page and no section text', () => {
    const file = fileURLToPath(new URL('../docs-index/docs-index.snapshot.json', import.meta.url))
    expect(statSync(file).size).toBeLessThanOrEqual(DOCS_SNAPSHOT_MAX_BYTES)
    const bundled = bundledDocsIndex()
    const network = bundled.pages.find((p) => p.slug === 'network')
    expect(network?.headings).toContain('When the hub cannot see its own address')
    expect(bundled.pages.every((p) => p.sections.length === 0)).toBe(true)
  })
})

describe('docs search and read', () => {
  const live = { index: fixture, source: 'live', note: null } as const

  it('ranks the page that answers the question first, with the section and a snippet', () => {
    const res = searchDocs({ ...live, query: 'docker bridge custom address' })
    expect(res.hits[0]?.slug).toBe('network')
    expect(res.hits[0]?.section).toBe('When the hub cannot see its own address')
    expect(res.hits[0]?.snippet).toMatch(/custom address/)
    expect(res.hits[0]?.url).toBe('https://dominevo.app/docs/network')
    expect(res.bodyIndexed).toBe(true)
  })

  it('ranks a title match above a body mention', () => {
    const res = searchDocs({ ...live, query: 'retention docker' })
    expect(res.hits.map((h) => h.slug)).toEqual(['recording/retention', 'network'])
    expect(searchDocs({ ...live, query: 'networking' }).hits.map((h) => h.slug)).toEqual([
      'network',
      'faq',
    ])
  })

  it('returns nothing for an unrelated query and honours the limit', () => {
    expect(searchDocs({ ...live, query: 'zzzzqq' }).hits).toEqual([])
    expect(searchDocs({ ...live, query: 'docker', limit: 1 }).hits).toHaveLength(1)
  })

  it('reads one section by heading, from a slug or a url', () => {
    const res = readDocs({
      ...live,
      slug: 'https://dominevo.app/docs/network#x',
      heading: 'cannot see',
    })
    expect(res).toMatchObject({
      status: 'ok',
      url: 'https://dominevo.app/docs/network',
      bodyNote: null,
    })
    if (res.status !== 'ok') throw new Error('expected ok')
    expect(res.sections).toHaveLength(1)
    expect(res.sections[0]?.text).toMatch(/Docker bridge/)
  })

  it('reads the section whose heading carries the anchor, with or without the #', () => {
    const anchored: DocsIndex = {
      ...fixture,
      pages: [
        {
          slug: 'get-started',
          url: 'https://dominevo.app/docs/get-started',
          title: 'Get started',
          description: '',
          headings: ['Keep it current [#keep-current]', 'Other'],
          sections: [
            { heading: 'Keep it current [#keep-current]', text: 'Update the hub.' },
            { heading: 'Other', text: 'Else.' },
          ],
        },
      ],
    }
    for (const heading of ['#keep-current', 'keep-current']) {
      const res = readDocs({
        index: anchored,
        source: 'live',
        note: null,
        slug: 'get-started',
        heading,
      })
      if (res.status !== 'ok') throw new Error('expected ok')
      expect(res.sections.map((x) => x.text)).toEqual(['Update the hub.'])
    }
  })

  it('a heading nothing carries returns the whole page and says so, never an empty read', () => {
    const res = readDocs({ ...live, slug: 'network', heading: 'Calibrate and keep it current' })
    if (res.status !== 'ok') throw new Error('expected ok')
    expect(res.sections.length).toBeGreaterThan(0)
    expect(res.bodyNote).toMatch(/no heading matching/)
  })

  it('every page the wizard names resolves, and reading it by its step anchor returns text or the outline', () => {
    const index = bundledDocsIndex()
    for (const step of bundledManifest().steps) {
      const slug = step.page.replace(/#.*$/, '')
      const anchor = step.page.includes('#') ? step.page.replace(/^.*#/, '') : undefined
      const res = readDocs({
        index,
        source: 'bundled',
        note: null,
        slug,
        ...(anchor === undefined ? {} : { heading: anchor }),
      })
      expect(res.status, `${step.id} -> ${step.page}`).toBe('ok')
      if (res.status !== 'ok') continue
      expect(res.headings.length + res.sections.length, step.page).toBeGreaterThan(0)
      // A step title is what an assistant types when the anchor is not a heading.
      const byTitle = readDocs({ index, source: 'bundled', note: null, slug, heading: step.title })
      expect(byTitle.status, `${step.id} by title`).toBe('ok')
    }
  })

  it('names missing pages with suggestions', () => {
    const res = readDocs({ ...live, slug: 'recording/other' })
    expect(res.status).toBe('not-found')
    if (res.status !== 'not-found') throw new Error('expected not-found')
    expect(res.suggestions).toContain('recording/retention')
  })

  it('says the body needs the live index when only the outline is here', () => {
    const outline: DocsIndex = {
      ...fixture,
      pages: fixture.pages.map((p) => ({ ...p, sections: [] })),
    }
    const res = readDocs({
      index: outline,
      source: 'bundled',
      note: 'the docs site answered 503',
      slug: 'network',
    })
    if (res.status !== 'ok') throw new Error('expected ok')
    expect(res.bodyNote).toMatch(/needs the live docs index/)
    expect(res.url).toBe('https://dominevo.app/docs/network')
    expect(res.headings).toContain('Your hub addresses')
  })
})
