/**
 * An `rn-plugin` entry from the addon to the shell (D1297): the declaration goes through the real
 * aggregator and the live `apps` router. The router does not check an output, so a malformed
 * declaration reaches the stamper and the client as the addon wrote it.
 */
import {
  type AppAssetDigest,
  type AppDeclaration,
  AppDeclarationSchema,
  type AppEntry,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { aggregateApps } from '../../../../../packages/system/src/builtins/apps-aggregator/aggregate-apps.js'
import { AppAssetStamper } from '../../../../../packages/system/src/builtins/apps-aggregator/app-asset-stamper.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'
import { readBeforeTracks, readWithTracks } from './phone-app-readers.js'

const STABLE = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: 30,
  version: '1.0.0+abc',
} as const satisfies AppEntry

const FULL: AppEntry = {
  ...STABLE,
  nativeModules: ['expo-screen-orientation'],
  signature: { keyId: 'k1', value: 'c2lnbmVk' },
  beta: {
    native: 'dist/rn-app/beta/index.native.js',
    web: 'dist/rn-app/beta/index.web.js',
    hostApi: 31,
    version: '1.1.0-beta+def',
    nativeModules: ['react-native-volume-manager'],
    signature: { keyId: 'k1', value: 'YmV0YQ' },
  },
}

const digest = (letter: string): AppAssetDigest => ({ sha256: letter.repeat(64), bytes: 9 })

function declared(id: string, entry: AppEntry): AppDeclaration {
  return {
    id,
    label: { key: 'apps.demo', fallback: 'Demo' },
    icon: { kind: 'glyph', name: 'box' },
    entry,
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

async function listed(entry: AppEntry, unreadable: readonly string[] = []) {
  return listedApps([declared('demo', entry)], unreadable)
}

async function listedApps(apps: readonly AppDeclaration[], unreadable: readonly string[] = []) {
  const logger = { warn: vi.fn() }
  const stamper = new AppAssetStamper({
    logger,
    fileOf: (_addonId, asset) => (unreadable.includes(asset) ? null : asset),
    digestOf: async (file) => digest(file.includes('/beta/') ? 'b' : 'a'),
  })
  const router = buildMountedCapRouterForTest('apps', () => ({
    listApps: async () =>
      stamper.stamp(
        await aggregateApps(
          apps.map((app) => ({ id: `${app.id}-addon`, listApps: async () => [app] })),
          { isAdmin: true },
          logger,
        ),
      ),
  }))
  return invokeProcedure(router, 'listApps', makeCtx('admin', { interactive: true }), {})
}

describe('apps.listApps: a native app entry arrives as declared', () => {
  it('an entry without the optional fields is unchanged', async () => {
    const answer = await listed(STABLE)
    expect(answer).toMatchObject({
      ok: true,
      value: [{ assets: { [STABLE.native]: digest('a'), [STABLE.web]: digest('a') } }],
    })
    if (!answer.ok) throw new Error('refused')
    expect(answer.value).toHaveProperty('0.app.entry', STABLE)
  })

  it('an entry with beta, nativeModules and signature arrives whole, both builds with digests', async () => {
    const answer = await listed(FULL)
    if (!answer.ok) throw new Error('refused')
    expect(answer.value).toHaveProperty('0.app.entry', FULL)
    expect(answer.value).toHaveProperty('0.assets', {
      'dist/rn-app/index.native.js': digest('a'),
      'dist/rn-app/index.web.js': digest('a'),
      'dist/rn-app/beta/index.native.js': digest('b'),
      'dist/rn-app/beta/index.web.js': digest('b'),
    })
  })

  it('an unreadable beta file is a missing key and leaves stable whole', async () => {
    const answer = await listed(FULL, ['dist/rn-app/beta/index.native.js'])
    if (!answer.ok) throw new Error('refused')
    expect(answer.value).toHaveProperty('0.assets', {
      'dist/rn-app/index.native.js': digest('a'),
      'dist/rn-app/index.web.js': digest('a'),
      'dist/rn-app/beta/index.web.js': digest('b'),
    })
  })
})

describe('apps.listApps as the phone reads it', () => {
  const build = {
    native: 'dist/rn-app/index.native.js',
    web: 'dist/rn-app/index.web.js',
    hostApi: 30,
    version: '1.0.0+abc',
  }
  const beta = {
    native: 'dist/rn-app/beta/index.native.js',
    web: 'dist/rn-app/beta/index.web.js',
    hostApi: 31,
    version: '1.1.0+def',
    nativeModules: ['react', 'react-native-volume-manager'],
  }

  it('both builds of an app arrive field by field', async () => {
    const answer = await listed(FULL)
    if (!answer.ok) throw new Error('refused')
    expect(readWithTracks(answer.value)).toEqual([
      {
        id: 'demo',
        stable: { ...build, nativeModules: ['expo-screen-orientation'] },
        beta: {
          ...beta,
          version: '1.1.0-beta+def',
          nativeModules: ['react-native-volume-manager'],
        },
      },
    ])
  })

  it('an app with only a beta is listed with its digests; an older shell leaves out that app alone', async () => {
    const answer = await listedApps([
      declared('fresh', { kind: 'rn-plugin', beta }),
      declared('good', STABLE),
    ])
    if (!answer.ok) throw new Error('refused')
    expect(answer.value).toHaveProperty('0.assets', {
      [beta.native]: digest('b'),
      [beta.web]: digest('b'),
    })
    const good = { id: 'good', stable: build, beta: null }
    expect(readWithTracks(answer.value)).toEqual([{ id: 'fresh', stable: null, beta }, good])
    expect(readBeforeTracks(answer.value)).toEqual([good])
  })
})

describe('apps.listApps: one malformed entry', () => {
  it.each([
    ['beta: null', JSON.stringify({ ...STABLE, beta: null })],
    ['no entry', undefined],
    ['a path that is not a string', JSON.stringify({ ...STABLE, native: 42 })],
    ['a beta path that is not a string', JSON.stringify({ ...STABLE, beta: { native: 'n' } })],
  ])('costs its own digests, not the list: %s', async (_name, json) => {
    const { entry: _entry, ...rest } = declared('bad', STABLE)
    const bad: AppDeclaration = Object.assign(
      JSON.parse(json === undefined ? '{}' : `{"entry":${json}}`),
      rest,
    )
    const answer = await listedApps([bad, declared('good', STABLE)])
    if (!answer.ok) throw new Error(`refused: ${answer.message}`)
    expect(answer.value).toEqual([
      { addonId: 'bad-addon', app: bad },
      {
        addonId: 'good-addon',
        app: declared('good', STABLE),
        assets: { [STABLE.native]: digest('a'), [STABLE.web]: digest('a') },
      },
    ])
  })
})

describe('the optional fields of an rn-plugin entry', () => {
  const parse = (entry: object): boolean =>
    AppDeclarationSchema.shape.entry.safeParse({ ...STABLE, ...entry }).success

  it.each([
    ['nothing more', {}, true],
    ['an empty module name', { nativeModules: [''] }, false],
    ['a signature with no key', { signature: { keyId: '', value: 'x' } }, false],
    ['a signature with no value', { signature: { keyId: 'k', value: '' } }, false],
    ['a beta with no version', { beta: { native: 'n', web: 'w', hostApi: 1 } }, false],
    ['a beta on host API 0', { beta: { native: 'n', web: 'w', hostApi: 0, version: '1' } }, false],
    ['a bare beta', { beta: { native: 'n', web: 'w', hostApi: 1, version: '1' } }, true],
  ])('%s', (_name, entry, accepted) => {
    expect(parse(entry)).toBe(accepted)
  })
})
