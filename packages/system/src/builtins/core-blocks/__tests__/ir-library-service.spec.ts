import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { IrLibraryService } from '../ir-library/ir-library-service.js'

const INVENTED_IR = [
  'Filetype: IR signals file',
  'Version: 1',
  '#',
  'name: Vol_up',
  'type: raw',
  'frequency: 38000',
  'duty_cycle: 0.330000',
  'data: 9000 4500 560 560 560 1690',
  '#',
  'name: Zorblax',
  'type: raw',
  'frequency: 38000',
  'duty_cycle: 0.330000',
  'data: 9000 4500 560 560',
].join('\n')

const TREE = {
  sha: 'tree-1',
  truncated: false,
  tree: [
    { path: 'Gadgets', type: 'tree', sha: 'a' },
    { path: 'Gadgets/Acme', type: 'tree', sha: 'b' },
    { path: 'Gadgets/Acme/Box.ir', type: 'blob', sha: 'blob-box' },
    { path: 'Gadgets/Acme/Readme.md', type: 'blob', sha: 'blob-readme' },
    { path: 'Widgets/Zed/Thing.ir', type: 'blob', sha: 'blob-thing' },
  ],
}

interface Harness {
  readonly service: IrLibraryService
  readonly urls: string[]
  readonly warnings: string[]
  setNow(ms: number): void
}

function harness(respond: (url: string) => Response): Harness {
  const urls: string[] = []
  const warnings: string[] = []
  let now = 1_000
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => {
      warnings.push(message)
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const service = new IrLibraryService({
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      urls.push(url)
      return respond(url)
    },
    now: () => now,
    logger,
    addonId: 'invented-addon',
  })
  return {
    service,
    urls,
    warnings,
    setNow: (ms) => {
      now = ms
    },
  }
}

const ok = (url: string): Response =>
  url.includes('/git/trees/') ? Response.json(TREE) : new Response(INVENTED_IR, { status: 200 })

describe('IrLibraryService', () => {
  it('declares the flipper-irdb and smartir sources with their categories', async () => {
    const { service } = harness(ok)
    const sources = await service.describe({})
    expect(sources.map((s) => s.id)).toEqual(['flipper-irdb', 'smartir'])
    expect(sources.every((s) => s.addonId === 'invented-addon' && s.status === 'ok')).toBe(true)
    expect(sources[0]?.categories).toEqual(['Gadgets', 'Widgets'])
  })

  it('names the format each source serves, also when the source is unreachable', async () => {
    const up = await harness(ok).service.describe({})
    expect(up.map((s) => [s.id, s.format])).toEqual([
      ['flipper-irdb', 'flipper'],
      ['smartir', 'smartir'],
    ])
    const down = await harness(() => new Response('{}', { status: 500 })).service.describe({})
    expect(down.map((s) => s.format)).toEqual(['flipper', 'smartir'])
  })

  it('lists a source it could not reach as failed with the reason, never as one with no categories', async () => {
    const h = harness(() => new Response('{}', { status: 500 }))
    const sources = await h.service.describe({})
    expect(sources[0]).toMatchObject({
      id: 'flipper-irdb',
      status: 'failed',
      error: { reason: 'unreachable' },
      categories: [],
    })
    expect(h.warnings.length).toBe(2)
  })

  it('serves the previous listing when a refresh fails, and says so', async () => {
    let up = true
    const h = harness((url) =>
      up || !url.includes('/git/trees/') ? ok(url) : new Response('{}', { status: 500 }),
    )
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    up = false
    h.setNow(1_000 + 60 * 60 * 1000)
    const again = await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(again.status).toBe('ok')
    expect(h.warnings.length).toBe(1)
  })

  it('shares one listing request between concurrent calls', async () => {
    const h = harness(ok)
    await Promise.all([
      h.service.browse({ sourceId: 'flipper-irdb', path: '' }),
      h.service.search({ sourceId: 'flipper-irdb', query: 'box' }),
      h.service.browse({ sourceId: 'flipper-irdb', path: 'Gadgets' }),
    ])
    expect(h.urls.filter((u) => u.includes('/git/trees/')).length).toBe(1)
  })

  it('remembers a failure for a minute instead of asking the host on every call', async () => {
    const h = harness(() => new Response('{}', { status: 500 }))
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(h.urls.length).toBe(1)
    h.setNow(1_000 + 61 * 1000)
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(h.urls.length).toBe(2)
  })

  it('refuses an answer larger than the cap, as unreachable', async () => {
    const h = harness((url) =>
      url.includes('/git/trees/')
        ? Response.json(TREE)
        : new Response('x', {
            status: 200,
            headers: { 'content-length': String(5 * 1024 * 1024) },
          }),
    )
    const read = await h.service.readFile({
      sourceId: 'flipper-irdb',
      fileId: 'Gadgets/Acme/Box.ir',
    })
    expect(read).toMatchObject({ status: 'failed', error: { reason: 'unreachable' } })
  })

  it('reports a file that is not a valid library file as invalid-file', async () => {
    const h = harness((url) =>
      url.includes('/git/trees/') ? Response.json(TREE) : new Response('not a library file'),
    )
    const read = await h.service.readFile({
      sourceId: 'flipper-irdb',
      fileId: 'Gadgets/Acme/Box.ir',
    })
    expect(read).toMatchObject({ status: 'failed', error: { reason: 'invalid-file' } })
  })

  it('reads at most four files at once for a coverage ask', async () => {
    const tree = {
      sha: 't',
      truncated: false,
      tree: Array.from({ length: 10 }, (_, i) => ({
        path: `Gadgets/F${i}.ir`,
        type: 'blob',
        sha: `s${i}`,
      })),
    }
    let active = 0
    let peak = 0
    const service = new IrLibraryService({
      fetchFn: async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes('/git/trees/')) return Response.json(tree)
        active += 1
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return new Response(INVENTED_IR)
      },
      now: () => 1,
      addonId: 'invented-addon',
      logger: silent(),
    })
    const covered = await service.coverage({
      sourceId: 'flipper-irdb',
      fileIds: tree.tree.map((t) => t.path),
      roleNames: ['volume_up'],
    })
    expect(covered.status).toBe('ok')
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('does not fetch a file twice: the second readFile is served from the cache', async () => {
    const h = harness(ok)
    const first = await h.service.readFile({
      sourceId: 'flipper-irdb',
      fileId: 'Gadgets/Acme/Box.ir',
    })
    expect(first.status).toBe('ok')
    const rawFetches = (): number =>
      h.urls.filter((u) => u.includes('raw.githubusercontent')).length
    expect(rawFetches()).toBe(1)
    const second = await h.service.readFile({
      sourceId: 'flipper-irdb',
      fileId: 'Gadgets/Acme/Box.ir',
    })
    expect(second).toEqual(first)
    expect(rawFetches()).toBe(1)
    expect(h.urls.filter((u) => u.includes('/git/trees/')).length).toBe(1)
  })

  it('reads the commands of a file in the payload types the bindings use', async () => {
    const { service } = harness(ok)
    const read = await service.readFile({ sourceId: 'flipper-irdb', fileId: 'Gadgets/Acme/Box.ir' })
    if (read.status !== 'ok') throw new Error('expected ok')
    expect(read.commands.map((c) => c.name)).toEqual(['Vol_up', 'Zorblax'])
    expect(read.commands[0]?.code.kind).toBe('raw')
  })

  it('answers the coverage of invented files with the whole-file role matching', async () => {
    const { service } = harness(ok)
    const covered = await service.coverage({
      sourceId: 'flipper-irdb',
      fileIds: ['Gadgets/Acme/Box.ir'],
      roleNames: ['volume_up', 'mute'],
    })
    expect(covered).toEqual({
      status: 'ok',
      files: [{ fileId: 'Gadgets/Acme/Box.ir', served: ['volume_up'], missing: ['mute'] }],
    })
  })

  it('keeps the coverage of the readable files when one file is not a library file, and names it in the log', async () => {
    const tree = {
      sha: 't',
      truncated: false,
      tree: [
        { path: 'Gadgets/Good.ir', type: 'blob', sha: 'g' },
        { path: 'Gadgets/Bad.ir', type: 'blob', sha: 'b' },
      ],
    }
    const metas: unknown[] = []
    const logger: IScopedLogger = {
      ...silent(),
      warn: (_message, ctx) => {
        metas.push(ctx?.meta)
      },
    }
    const service = new IrLibraryService({
      fetchFn: async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes('/git/trees/')) return Response.json(tree)
        return new Response(url.endsWith('Bad.ir') ? 'garbage' : INVENTED_IR)
      },
      now: () => 1,
      addonId: 'invented-addon',
      logger,
    })
    const covered = await service.coverage({
      sourceId: 'flipper-irdb',
      fileIds: ['Gadgets/Good.ir', 'Gadgets/Bad.ir'],
      roleNames: ['volume_up'],
    })
    expect(covered).toEqual({
      status: 'ok',
      files: [
        { fileId: 'Gadgets/Good.ir', served: ['volume_up'], missing: [] },
        { fileId: 'Gadgets/Bad.ir', served: [], missing: ['volume_up'] },
      ],
    })
    expect(metas).toContainEqual(
      expect.objectContaining({ fileId: 'Gadgets/Bad.ir', reason: 'invalid-file' }),
    )
  })

  it('browses folders first from the cached listing and searches by name and category', async () => {
    const h = harness(ok)
    const root = await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(root).toEqual({
      status: 'ok',
      entries: [
        { kind: 'dir', path: 'Gadgets', name: 'Gadgets' },
        { kind: 'dir', path: 'Widgets', name: 'Widgets' },
      ],
    })
    const found = await h.service.search({ sourceId: 'flipper-irdb', query: 'thing' })
    if (found.status !== 'ok') throw new Error('expected ok')
    expect(found.files.map((f) => f.fileId)).toEqual(['Widgets/Zed/Thing.ir'])
    const narrowed = await h.service.search({
      sourceId: 'flipper-irdb',
      query: '',
      category: 'Gadgets',
    })
    if (narrowed.status !== 'ok') throw new Error('expected ok')
    expect(narrowed.files.map((f) => f.fileId)).toEqual(['Gadgets/Acme/Box.ir'])
    expect(h.urls.filter((u) => u.includes('/git/trees/')).length).toBe(1)
  })

  it('refetches the listing after its TTL', async () => {
    const h = harness(ok)
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    h.setNow(1_000 + 60 * 60 * 1000)
    await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(h.urls.filter((u) => u.includes('/git/trees/')).length).toBe(2)
  })

  it('types a rate limit with its retry time, and logs the refusal with the reason', async () => {
    const h = harness(
      () =>
        new Response('{}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000' },
        }),
    )
    const result = await h.service.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(result).toEqual({
      status: 'failed',
      error: { reason: 'rate-limited', message: expect.any(String), retryAt: 2_000_000 },
    })
    expect(h.warnings.length).toBe(1)
  })

  it('types a network failure as unreachable and a missing file as not-found', async () => {
    const down = new IrLibraryService({
      fetchFn: async () => {
        throw new Error('boom')
      },
      now: () => 1,
      addonId: 'invented-addon',
      logger: silent(),
    })
    const unreachable = await down.browse({ sourceId: 'flipper-irdb', path: '' })
    expect(unreachable).toMatchObject({ status: 'failed', error: { reason: 'unreachable' } })

    const h = harness(ok)
    const missing = await h.service.readFile({ sourceId: 'flipper-irdb', fileId: 'Nope/Gone.ir' })
    expect(missing).toMatchObject({ status: 'failed', error: { reason: 'not-found' } })
    expect(h.warnings.length).toBe(1)
  })

  it('refuses an unknown source as not-found', async () => {
    const { service } = harness(ok)
    const result = await service.browse({ sourceId: 'invented', path: '' })
    expect(result).toMatchObject({ status: 'failed', error: { reason: 'not-found' } })
  })
})

function silent(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}
