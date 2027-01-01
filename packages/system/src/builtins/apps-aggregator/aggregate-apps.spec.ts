import type { AppDeclaration, IAppSourceProvider } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { aggregateApps } from './aggregate-apps.js'

function makeApp(id: string, over: Partial<AppDeclaration> = {}): AppDeclaration {
  return {
    id,
    label: { key: `apps.${id}`, fallback: id },
    icon: { kind: 'glyph', name: 'box' },
    entry: { kind: 'native', route: `/${id}` },
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
    ...over,
  }
}

function source(id: string, apps: readonly AppDeclaration[]): IAppSourceProvider & { id: string } {
  return { id, listApps: () => Promise.resolve(apps) }
}

function failing(id: string): IAppSourceProvider & { id: string } {
  return { id, listApps: () => Promise.reject(new Error('boom')) }
}

function makeLogger() {
  return { warn: vi.fn() }
}

describe('aggregateApps', () => {
  it('stamps the owning package next to addonId; an unplaced addon carries neither field', async () => {
    const out = await aggregateApps(
      [source('a', [makeApp('one')]), source('b', [makeApp('two')])],
      { isAdmin: true },
      makeLogger(),
      new Map(),
      (addonId) => (addonId === 'a' ? { name: '@example/a', version: '1.2.3' } : undefined),
    )
    expect(out[0]).toMatchObject({
      addonId: 'a',
      addonVersion: '1.2.3',
      packageName: '@example/a',
    })
    expect(out[1]).not.toHaveProperty('addonVersion')
    expect(out[1]).not.toHaveProperty('packageName')
  })

  it('takes the package name from the roster, never from the declaration', async () => {
    const claimed = { ...makeApp('one'), packageName: '@example/claimed', author: { any: 1 } }
    const out = await aggregateApps(
      [source('a', [claimed])],
      { isAdmin: true },
      makeLogger(),
      new Map(),
      () => ({ name: '@example/a', version: '1.2.3' }),
    )
    expect(out[0]?.packageName).toBe('@example/a')
    expect(out[0]).not.toHaveProperty('author')
  })

  it('merges two providers and stamps each app with its addonId', async () => {
    const logger = makeLogger()
    const out = await aggregateApps(
      [source('a', [makeApp('one')]), source('b', [makeApp('two')])],
      { isAdmin: true },
      logger,
    )
    expect(out.map((i) => [i.addonId, i.app.id])).toEqual([
      ['a', 'one'],
      ['b', 'two'],
    ])
  })

  it('hides adminOnly apps, admin-only nav items and out-of-scope apps from a non-admin', async () => {
    const logger = makeLogger()
    const admin = makeApp('admin', { adminOnly: true })
    const userOnly = makeApp('userOnly', { roles: ['user'] })
    const adminScoped = makeApp('adminScoped', { roles: ['admin'] })
    const mixed = makeApp('mixed', {
      nav: [
        {
          id: 's',
          label: null,
          items: [
            { id: 'pub', label: { key: 'k1', fallback: 'Pub' }, icon: 'x', path: '/p' },
            {
              id: 'adm',
              label: { key: 'k2', fallback: 'Adm' },
              icon: 'x',
              path: '/a',
              adminOnly: true,
            },
          ],
        },
      ],
    })
    const sources = [source('a', [admin, userOnly, adminScoped, mixed])]

    const asUser = await aggregateApps(sources, { isAdmin: false }, logger)
    expect(asUser.map((i) => i.app.id)).toEqual(['userOnly', 'mixed'])
    expect(asUser[1]?.app.nav[0]?.items.map((i) => i.id)).toEqual(['pub'])

    const asAdmin = await aggregateApps(sources, { isAdmin: true }, logger)
    expect(asAdmin.map((i) => i.app.id)).toEqual(['admin', 'adminScoped', 'mixed'])
    expect(asAdmin[2]?.app.nav[0]?.items.map((i) => i.id)).toEqual(['pub', 'adm'])
  })

  it('shows a person only the apps whose app:<id> root is effective for them (planning#921)', async () => {
    const logger = makeLogger()
    const sources = [
      source('viewer', [makeApp('viewer')]),
      source('media', [makeApp('media')]),
      source('admin', [makeApp('admin', { adminOnly: true })]),
      source('homematic-ccu', [makeApp('homematic-ccu')]),
    ]
    const asPerson = await aggregateApps(
      sources,
      { isAdmin: false, features: ['app:viewer', 'app:media', 'media.library'] },
      logger,
    )
    expect(asPerson.map((i) => i.app.id)).toEqual(['viewer', 'media'])
  })

  it('offers an app that requires a feature only to a person who holds it, and always to an admin (D1170)', async () => {
    const logger = makeLogger()
    const gated = makeApp('gated', { requiresFeature: 'tool.use' })
    const sources = [source('a', [gated])]
    const ids = async (caller: Parameters<typeof aggregateApps>[1]) =>
      (await aggregateApps(sources, caller, logger)).map((i) => i.app.id)
    expect(await ids({ isAdmin: true })).toEqual(['gated'])
    expect(await ids({ isAdmin: false, features: ['app:gated', 'tool.use'] })).toEqual(['gated'])
    // The app root alone is not enough: the feature is what the hub methods behind it check.
    expect(await ids({ isAdmin: false, features: ['app:gated'] })).toEqual([])
    expect(await ids({ isAdmin: false })).toEqual([])
  })

  describe('one app id declared by two addons', () => {
    const hubServed = makeApp('calendar', {
      entry: {
        kind: 'rn-plugin',
        native: 'dist/rn-app/calendar/index.native.js',
        web: 'dist/rn-app/calendar/index.web.js',
        hostApi: 1,
        version: '1.0.0+abc',
      },
    })
    const builtin = makeApp('calendar', { entry: { kind: 'native', route: '/calendar' } })

    it('keeps the hub-served declaration over the native one, whatever the load order', async () => {
      const first = await aggregateApps(
        [source('core-apps', [hubServed]), source('calendars', [builtin])],
        { isAdmin: true },
        makeLogger(),
      )
      const second = await aggregateApps(
        [source('calendars', [builtin]), source('core-apps', [hubServed])],
        { isAdmin: true },
        makeLogger(),
      )
      for (const out of [first, second]) {
        expect(out.map((i) => [i.addonId, i.app.entry.kind])).toEqual([['core-apps', 'rn-plugin']])
      }
    })

    it('a bundle with only a beta does not take the place of an app everybody can open', async () => {
      const beta = { native: 'n.js', web: 'w.js', hostApi: 1, version: '1.0.0+abc' }
      const native = source('b', [makeApp('calendar')])
      const betaOnly = source('a', [makeApp('calendar', { entry: { kind: 'rn-plugin', beta } })])
      for (const sources of [
        [native, betaOnly],
        [betaOnly, native],
      ]) {
        const out = await aggregateApps(sources, { isAdmin: true }, makeLogger())
        expect(out.map((i) => i.addonId)).toEqual(['b'])
      }
    })

    it('breaks a tie between two declarations of one kind by addon id, not by load order', async () => {
      const a = source('a-addon', [builtin])
      const b = source('b-addon', [builtin])
      const one = await aggregateApps([a, b], { isAdmin: true }, makeLogger())
      const two = await aggregateApps([b, a], { isAdmin: true }, makeLogger())
      expect(one.map((i) => i.addonId)).toEqual(['a-addon'])
      expect(two.map((i) => i.addonId)).toEqual(['a-addon'])
    })
  })

  it('says which app came without a nav, and nothing about one whose nav is empty', async () => {
    const { nav: _nav, ...rest } = makeApp('calendar')
    const logger = makeLogger()
    const bare: AppDeclaration = JSON.parse(JSON.stringify(rest))
    await aggregateApps([source('a', [bare, makeApp('chat')])], { isAdmin: true }, logger)
    expect(logger.warn.mock.calls).toEqual([
      ['app declared without nav', { meta: { sourceId: 'a', appId: 'calendar' } }],
    ])
  })

  it('a declaration without entry or nav costs no other app its place', async () => {
    const { entry: _entry, nav: _nav, ...rest } = makeApp('calendar')
    const broken: AppDeclaration = Object.assign(JSON.parse('{}'), rest)
    const good = source('b', [makeApp('calendar'), makeApp('other')])
    for (const sources of [
      [source('a', [broken]), good],
      [good, source('a', [broken])],
    ]) {
      const out = await aggregateApps(sources, { isAdmin: false }, makeLogger())
      expect(out.map((i) => [i.addonId, i.app.id])).toEqual([
        ['b', 'calendar'],
        ['b', 'other'],
      ])
    }
    const alone = await aggregateApps([source('a', [broken])], { isAdmin: false }, makeLogger())
    expect(alone).toMatchObject([{ addonId: 'a', app: { id: 'calendar', nav: [] } }])
  })

  it('shows a person with no effective features no app at all', async () => {
    const out = await aggregateApps(
      [source('viewer', [makeApp('viewer')])],
      { isAdmin: false, features: [] },
      makeLogger(),
    )
    expect(out).toEqual([])
  })

  it('skips a failing provider, logs its reason and still serves the others', async () => {
    const logger = makeLogger()
    const out = await aggregateApps(
      [failing('bad'), source('good', [makeApp('ok')])],
      { isAdmin: true },
      logger,
    )
    expect(out.map((i) => i.app.id)).toEqual(['ok'])
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      'app-source provider failed',
      expect.objectContaining({
        meta: expect.objectContaining({ sourceId: 'bad', error: 'boom' }),
      }),
    )
  })

  it('orders by `order` then declaration order', async () => {
    const out = await aggregateApps(
      [
        source('a', [
          makeApp('late', { order: 20 }),
          makeApp('early', { order: 1 }),
          makeApp('none'),
        ]),
      ],
      { isAdmin: true },
      makeLogger(),
    )
    expect(out.map((i) => i.app.id)).toEqual(['early', 'late', 'none'])
  })

  it('lists the same app once when several nodes report it, keeping the first provider, and one app id of another addon adds no second entry', async () => {
    const out = await aggregateApps(
      [
        {
          id: 'admin',
          listApps: () =>
            Promise.resolve([makeApp('admin', { icon: { kind: 'glyph', name: 'hub' } })]),
        },
        {
          id: 'admin',
          listApps: () =>
            Promise.resolve([makeApp('admin', { icon: { kind: 'image', asset: 'assets/a.svg' } })]),
        },
        source('other', [makeApp('admin')]),
      ],
      { isAdmin: true },
      makeLogger(),
    )
    expect(out.map((i) => [i.addonId, i.app.icon])).toEqual([
      ['admin', { kind: 'glyph', name: 'hub' }],
    ])
  })

  it('serves a failing provider from its last good snapshot', async () => {
    const lastGood = new Map<string, readonly AppDeclaration[]>()
    const logger = makeLogger()
    let fail = false
    const flaky: IAppSourceProvider & { id: string } = {
      id: 'flaky',
      listApps: () =>
        fail ? Promise.reject(new Error('race')) : Promise.resolve([makeApp('kept')]),
    }
    await aggregateApps([flaky], { isAdmin: true }, logger, lastGood)
    fail = true
    const out = await aggregateApps([flaky], { isAdmin: true }, logger, lastGood)
    expect(out.map((i) => i.app.id)).toEqual(['kept'])
    expect(logger.warn).toHaveBeenCalledWith(
      'app-source provider failed',
      expect.objectContaining({ meta: expect.objectContaining({ sourceId: 'flaky' }) }),
    )
    const gone = await aggregateApps([], { isAdmin: true }, logger, lastGood)
    expect(gone).toEqual([])
    expect(lastGood.size).toBe(0)
  })

  it('orders two apps without `order` as declared, never NaN', async () => {
    const out = await aggregateApps(
      [source('a', [makeApp('x'), makeApp('y', { order: 1 }), makeApp('z')])],
      { isAdmin: true },
      makeLogger(),
    )
    expect(out.map((i) => i.app.id)).toEqual(['y', 'x', 'z'])
  })
})
