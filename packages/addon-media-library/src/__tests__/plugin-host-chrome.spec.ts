import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Viewer 0.1.37 draws the shell strip (app name, Back) above a plugin and answers Back through the
 * kit's optional `useHostBack`. The plugin carries no header of its own and must still run on a
 * host whose kit has no such export.
 */
const here = dirname(fileURLToPath(import.meta.url))
const nodeRequire = createRequire(import.meta.url)
const React = nodeRequire('react')
const { renderToString } = nodeRequire('react-dom/server')

type Handler = () => boolean
interface Loaded {
  readonly Root: (props: { appId: string; initialPath: string }) => unknown
}

const out = mkdtempSync(join(tmpdir(), 'ml-chrome-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))
beforeAll(() => {
  // The real plugin build (a script outside this package's rootDir, so it runs as a process).
  const root = join(here, '..', '..', '..', '..')
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(root, 'scripts', 'build-rn-plugin.ts'),
      join(here, '..', 'rn-app', 'index.tsx'),
      out,
    ],
    { cwd: root, stdio: 'pipe' },
  )
}, 60_000)

function div(name: string): (p: { children?: unknown }) => unknown {
  return (p) => React.createElement('div', { 'data-c': name }, p.children)
}

function load(kit: Record<string, unknown>, setterCalls: unknown[] = []): Loaded {
  const base: Record<string, unknown> = {
    useKitTheme: () => ({
      colors: new Proxy({}, { get: () => '#000' }),
      spacing: { sm: 4, md: 8 },
      radius: { lg: 8 },
      typography: { size: { sm: 12 } },
    }),
    useT: () => (_k: string, fallback: string) => fallback,
    useHubUrl: () => (p: string) => p,
    useAuthHeaders: () => () => undefined,
    EmptyState: (p: { title: string }) => React.createElement('p', null, p.title),
    useCapQuery: (_cap: string, method: string) =>
      method === 'getItem'
        ? { data: { title: 'Heat', playPath: '/p' }, isLoading: false, isError: false, error: null }
        : { data: { items: [] }, isLoading: false, isError: false, error: null },
    SkeletonBox: div('skeleton'),
    ScreenHeader: (p: { title?: string }) => React.createElement('header', null, p.title, 'BACK'),
    ...kit,
  }
  const hosts: Record<string, unknown> = {
    // useState whose setter records its calls: SSR cannot re-render, but the Back handler's effect can be seen.
    react: {
      ...React,
      useState: (init: unknown) => {
        const [value, set] = React.useState(init)
        return [
          value,
          (next: unknown) => {
            setterCalls.push(next)
            set(next)
          },
        ]
      },
    },
    'react-native': {
      View: div('view'),
      Text: div('text'),
      Pressable: div('pressable'),
      FlatList: div('list'),
    },
    'expo-image': { Image: div('image') },
    'react-native-video': { __esModule: true, default: div('video') },
    '@dominevo/viewer-kit': base,
  }
  const mod: { exports: Record<string, unknown> } = { exports: {} }
  new Function('require', 'module', 'exports', readFileSync(join(out, 'index.native.js'), 'utf8'))(
    (id: string) => hosts[id],
    mod,
    mod.exports,
  )
  return { Root: mod.exports['default'] as Loaded['Root'] }
}

describe('media plugin under the host shell strip', () => {
  it('draws no header of its own (the strip carries the app name)', () => {
    const { Root } = load({ useHostBack: () => undefined })
    const html: string = renderToString(
      React.createElement(Root, { appId: 'media-plugin', initialPath: '/' }),
    )
    expect(html).not.toContain('<header')
    expect(html).not.toContain('Media (plugin)')
  })

  it('registers a Back handler that leaves the app while the list shows', () => {
    const handlers: Handler[] = []
    const { Root } = load({ useHostBack: (h: Handler) => void handlers.push(h) })
    renderToString(React.createElement(Root, { appId: 'media-plugin', initialPath: '/' }))
    expect(handlers).toHaveLength(1)
    expect(handlers[0]?.()).toBe(false)
  })

  it('renders on a host whose kit has no useHostBack', () => {
    const { Root } = load({})
    expect(() =>
      renderToString(React.createElement(Root, { appId: 'media-plugin', initialPath: '/' })),
    ).not.toThrow()
  })

  it('with the hook: the player has no header, shows the title as plain text, and Back closes it', () => {
    const handlers: Handler[] = []
    const setterCalls: unknown[] = []
    const { Root } = load({ useHostBack: (h: Handler) => void handlers.push(h) }, setterCalls)
    const html: string = renderToString(
      React.createElement(Root, { appId: 'media-plugin', initialPath: '/play/42' }),
    )
    expect(html).not.toContain('<header')
    expect(html).toContain('Heat')
    expect(handlers[0]?.()).toBe(true)
    expect(setterCalls).toEqual([null])
  })

  it('without the hook: the player keeps its own back header (the host draws no strip)', () => {
    const { Root } = load({})
    const html: string = renderToString(
      React.createElement(Root, { appId: 'media-plugin', initialPath: '/play/42' }),
    )
    expect(html).toContain('<header')
    expect(html).toContain('BACK')
    expect(html).toContain('Heat')
  })
})
