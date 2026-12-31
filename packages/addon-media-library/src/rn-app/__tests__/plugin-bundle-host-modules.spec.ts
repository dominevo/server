// @vitest-environment jsdom
/**
 * The BUILT bundle against the host's modules, evaluated the way the viewer evaluates it.
 *
 * A default import of a host module compiles to `__toESM(require(id)).default`. In a package whose files
 * count as Node ES modules (`"type": "module"`), or against a host object without `__esModule`, that is
 * the whole module and not its default export: the app then breaks on the phone while every spec that
 * imports the source stays green. The three host modules used by their default export are the storage,
 * the video and React; the app is run here from its bundle until it has used all of them.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as React from 'react'
import * as ReactQuery from '@tanstack/react-query'
import * as ReactNative from 'react-native'
import * as ReactNativeVideo from 'react-native-video'
import * as VolumeManager from 'react-native-volume-manager'
import * as ExpoImage from 'expo-image'
import * as LinearGradient from 'expo-linear-gradient'
import * as SafeArea from 'react-native-safe-area-context'
import * as ReactNavigation from '@react-navigation/native'
import * as ViewerKit from '@dominevo/viewer-kit'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, waitFor } from '@testing-library/react'
import { MEDIA_DEVICE_STORAGE_KEY } from '../media-continuity.js'
import { MEDIA_PREFS_STORAGE_KEY } from '../media-prefs-store.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

const STORAGE = '@react-native-async-storage/async-storage'
const root = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const out = mkdtempSync(join(tmpdir(), 'ml-host-modules-'))

beforeAll(() => {
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(root, 'scripts', 'build-rn-plugin.ts'),
      join(import.meta.dirname, '..', 'index.tsx'),
      out,
    ],
    { cwd: root, stdio: 'pipe' },
  )
}, 120_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))
afterEach(cleanup)

/** A module as the phone's bundler hands it over: the flag is there but NOT enumerable. */
function bundled<T extends object>(exports: T): T {
  const module = { ...exports }
  Object.defineProperty(module, '__esModule', { value: true, enumerable: false })
  return module
}

interface Page {
  readonly name: string
  readonly component: React.ComponentType<{ route: { name: string; params: object } }>
}

/** The host's native stack, showing one page of the app (the shared stand-in shows none). */
function stackShowing(name: string, params: object) {
  const Screen = (_page: Page): null => null
  const Navigator = ({ children }: { readonly children?: React.ReactNode }): React.ReactNode =>
    React.Children.map(children, (child) =>
      React.isValidElement<Page>(child) && child.props.name === name
        ? React.createElement(child.props.component, { route: { name, params } })
        : null,
    )
  return { createNativeStackNavigator: () => ({ Navigator, Screen }) }
}

interface PluginModule {
  exports: { default?: React.ComponentType<{ appId: string; initialPath: string }> }
}

/** The viewer's `evaluatePlugin`: the source is a function body over the host's `require`. */
function evaluate(source: string, storage: object, extra: object = {}): PluginModule['exports'] {
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    '@tanstack/react-query': ReactQuery,
    'react-native': bundled(ReactNative),
    // the viewer spreads this one and puts its own video in, with an enumerable flag
    'react-native-video': { ...ReactNativeVideo, __esModule: true },
    'react-native-volume-manager': bundled(VolumeManager),
    'expo-image': bundled(ExpoImage),
    'expo-linear-gradient': bundled(LinearGradient),
    'react-native-safe-area-context': bundled(SafeArea),
    '@react-navigation/native': { ...ReactNavigation, __esModule: true },
    '@react-navigation/native-stack': bundled(stackShowing('Play', { id: 'm1' })),
    '@dominevo/viewer-kit': bundled(ViewerKit),
    [STORAGE]: bundled({ default: storage }),
    ...extra,
  }
  const hostRequire = (id: string): unknown => {
    if (!(id in modules)) throw new Error(`module ${id} is not provided by this app`)
    return modules[id]
  }
  const module: PluginModule = { exports: {} }
  new Function('require', 'module', 'exports', source)(hostRequire, module, module.exports)
  return module.exports
}

const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 6_000_000,
  progress: null,
}

describe.each(['native', 'web'])('the %s bundle on the host', (target) => {
  const source = (): string => readFileSync(join(out, `index.${target}.js`), 'utf8')

  it('reads and writes the storage of the device, and plays with the video of the host', async () => {
    const kept = new Map<string, string>()
    const getItem = vi.fn(async (key: string) => kept.get(key) ?? null)
    const setItem = vi.fn(async (key: string, value: string) => void kept.set(key, value))
    const App = evaluate(source(), { getItem, setItem }).default
    if (App === undefined) throw new Error('the bundle has no default component')
    mountScreen(React.createElement(App, { appId: 'media', initialPath: '/play/m1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(getItem).toHaveBeenCalledWith(MEDIA_PREFS_STORAGE_KEY))
    await waitFor(() => expect(getItem).toHaveBeenCalledWith(MEDIA_DEVICE_STORAGE_KEY))
    await waitFor(() => expect(kept.get(MEDIA_DEVICE_STORAGE_KEY)).toBeTruthy())
    await waitFor(() => expect(fakeHost.videosOpen).toBe(1))
  })

  // The other runs hand over no `dominevo-media-device`, as an older app does: the player still opens.
  it.runIf(target === 'native')('uses the device module of an app that has one', async () => {
    const addOutputListener = vi.fn(() => ({ remove: () => undefined }))
    const App = evaluate(
      source(),
      { getItem: async () => null, setItem: async () => undefined },
      { 'dominevo-media-device': bundled({ addOutputListener }) },
    ).default
    if (App === undefined) throw new Error('the bundle has no default component')
    mountScreen(React.createElement(App, { appId: 'media', initialPath: '/play/m1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(addOutputListener).toHaveBeenCalled())
  })

  it('takes the default of no host module as Node would: that is the whole module', () => {
    const asNode = [...source().matchAll(/__toESM\(require\("([^"]+)"\), 1\)/g)].map((m) => m[1])
    // React has no default of its own: whole or not is the same object there
    expect(asNode.filter((id) => id !== 'react')).toEqual([])
  })
})
