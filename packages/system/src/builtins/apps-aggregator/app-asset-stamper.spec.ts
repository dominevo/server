import type { AppAssetDigest, AppDeclaration, AppEntry, AppInfo } from '@dominevo/types'
import { AppInfoSchema } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { AppAssetStamper, type AppAssetStamperDeps } from './app-asset-stamper.js'

const PLUGIN: AppEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: 1,
  version: '1.0.0+abc',
}

function info(addonId: string, entry: AppEntry): AppInfo {
  const app: AppDeclaration = {
    id: addonId,
    label: { key: 'k', fallback: addonId },
    icon: { kind: 'glyph', name: 'box' },
    entry,
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
  return { addonId, app }
}

const digest = (letter: string): AppAssetDigest => ({ sha256: letter.repeat(64), bytes: 7 })

function stamper(over: Partial<AppAssetStamperDeps> = {}) {
  const warn = vi.fn()
  const made = new AppAssetStamper({
    logger: { warn },
    fileOf: (addonId, asset) => `/pkg/${addonId}/${asset}`,
    digestOf: async (file) => digest(file.endsWith('web.js') ? 'b' : 'a'),
    ...over,
  })
  return { made, warn }
}

describe('AppAssetStamper', () => {
  it('stamps both files of a bundle, keyed as the entry spells them', async () => {
    const digestOf = vi.fn(async (file: string) => digest(file.endsWith('web.js') ? 'b' : 'a'))
    const [out] = await stamper({ digestOf }).made.stamp([info('demo', PLUGIN)])
    expect(out?.assets).toEqual({
      'dist/rn-app/index.native.js': digest('a'),
      'dist/rn-app/index.web.js': digest('b'),
    })
    expect(digestOf.mock.calls.map(([file]) => file)).toEqual([
      '/pkg/demo/dist/rn-app/index.native.js',
      '/pkg/demo/dist/rn-app/index.web.js',
    ])
    expect(AppInfoSchema.parse(out)).toEqual(out)
  })

  it('an app that names no file is left alone', async () => {
    const { made, warn } = stamper()
    const given = info('demo', { kind: 'native', route: '/demo' })
    expect(await made.stamp([given])).toEqual([given])
    expect(warn).not.toHaveBeenCalled()
  })

  it('an app with only a beta is stamped and is not called malformed', async () => {
    const { made, warn } = stamper()
    const beta = { native: 'dist/rn-app/beta/n.js', web: 'dist/rn-app/beta/web.js' }
    const entry: AppEntry = {
      kind: 'rn-plugin',
      beta: { ...beta, hostApi: 1, version: '1.0.0+abc' },
    }
    const [out] = await made.stamp([info('demo', entry)])
    expect(out).toEqual({
      ...info('demo', entry),
      assets: { [beta.native]: digest('a'), [beta.web]: digest('b') },
    })
    expect(AppInfoSchema.parse(out)).toEqual(out)
    expect(warn).not.toHaveBeenCalled()
  })

  it('a file that cannot be read is a missing key and touches no other app', async () => {
    const { made } = stamper({
      fileOf: (addonId, asset) => (addonId === 'bad' ? null : asset),
      digestOf: async (file) => {
        if (file.endsWith('web.js')) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
        return digest('a')
      },
    })
    const out = await made.stamp([info('bad', PLUGIN), info('good', PLUGIN)])
    expect(out.map((i) => i.assets)).toEqual([{}, { 'dist/rn-app/index.native.js': digest('a') }])
  })

  it('a resolver that throws is a missing key too', async () => {
    const { made } = stamper({
      fileOf: () => {
        throw new Error('no resolver')
      },
    })
    expect((await made.stamp([info('demo', PLUGIN)]))[0]?.assets).toEqual({})
  })

  it('a slow file does not hold the list back', async () => {
    const { made, warn } = stamper({ digestOf: () => new Promise(() => undefined), timeoutMs: 10 })
    expect((await made.stamp([info('demo', PLUGIN)]))[0]?.assets).toEqual({})
    expect(warn).toHaveBeenCalledWith('app asset has no digest', {
      meta: {
        addonId: 'demo',
        asset: 'dist/rn-app/index.native.js',
        reason: 'not read in time',
      },
    })
  })

  it('a malformed entry costs only its own digests, logged once with the addon and the app', async () => {
    const { made, warn } = stamper()
    const good = info('good', PLUGIN)
    for (const [index, broken] of [
      '{}',
      '{"entry":null}',
      '{"entry":{"kind":"rn-plugin"}}',
    ].entries()) {
      const bad = info(`bad${index}`, PLUGIN)
      const { entry: _entry, ...rest } = bad.app
      const app: AppDeclaration = Object.assign(JSON.parse(broken), rest)
      const list = [{ ...bad, app }, good]
      for (let ask = 0; ask < 2; ask += 1) {
        const out = await made.stamp(list)
        expect(out[0]).toEqual({ ...bad, app })
        expect(Object.keys(out[1]?.assets ?? {})).toHaveLength(2)
      }
      expect(warn).toHaveBeenCalledTimes(index + 1)
      expect(warn).toHaveBeenLastCalledWith('app entry is malformed, its files have no digest', {
        meta: { addonId: bad.addonId, appId: bad.app.id, reason: expect.any(String) },
      })
    }
  })

  it('logs a failure once per change', async () => {
    let failure: string | null = 'ENOENT'
    const { made, warn } = stamper({
      digestOf: async () => {
        if (failure !== null) throw Object.assign(new Error('x'), { code: failure })
        return digest('a')
      },
    })
    const list = [info('demo', { ...PLUGIN, web: PLUGIN.native })]
    const logged = async (): Promise<number> => {
      await made.stamp(list)
      return warn.mock.calls.length
    }
    expect(await logged()).toBe(1)
    expect(await logged()).toBe(1)
    failure = 'EACCES'
    expect(await logged()).toBe(2)
    failure = null
    expect(await logged()).toBe(2)
    failure = 'EACCES'
    expect(await logged()).toBe(3)
  })

  it('what an addon wrote as assets is replaced or removed', async () => {
    const forged = { 'dist/rn-app/index.native.js': digest('f'), extra: digest('f') }
    const plugin = info('demo', PLUGIN)
    const builtin = info('other', { kind: 'native', route: '/x' })
    const { made } = stamper({ fileOf: () => null })
    const out = await made.stamp([
      { ...plugin, assets: forged, app: Object.assign({}, plugin.app, { assets: forged }) },
      { ...builtin, assets: forged, app: Object.assign({}, builtin.app, { assets: forged }) },
    ])
    expect(out[0]?.assets).toEqual({})
    expect(out[1]).not.toHaveProperty('assets')
    for (const stamped of out) expect(stamped.app).not.toHaveProperty('assets')
  })
})
