/**
 * The built Admin app against a fake host: the bundle must stay evaluable on the viewer (only host
 * modules required, nothing block-scoped for Hermes), declare the host API the hub advertises, and
 * mount the shell the other sections are built into.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_HOST_API } from '../../server/admin-native-app'
import { FAKE_EXPO_IMAGE } from './thumb-attrs.js'
import { RAW_AGENT, RAW_DIRECTORY, RAW_HUB, RAW_LOCATIONS, RAW_STATUS } from './fixtures.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = mkdtempSync(join(tmpdir(), 'admin-app-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))
beforeAll(() => {
  const root = join(here, '..', '..', '..', '..', '..')
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(root, 'scripts', 'build-rn-plugin.ts'),
      join(here, '..', 'index.tsx'),
      out,
    ],
    { cwd: root, stdio: 'pipe' },
  )
}, 120_000)

const native = (): string => readFileSync(join(out, 'index.native.js'), 'utf8')

interface FakeSection {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly render: () => React.ReactElement
}
interface FakeAppSectionsProps {
  readonly sections: readonly FakeSection[]
  readonly initial?: string
  readonly stateKey?: string
  readonly settings?: { readonly render?: () => React.ReactElement }
}
type Answers = Readonly<Record<string, unknown>>
interface FakeQuery {
  readonly status: 'pending' | 'error' | 'success'
  readonly data: unknown
  readonly error: { readonly message: string } | null
  readonly isFetching: boolean
  readonly refetch: () => Promise<void>
}
interface FakeHost {
  isAdmin: boolean
  /** `cap.method` → the answer; a key that is absent stays pending, an `Error` is a failed read. */
  answers: Answers
  shell: FakeAppSectionsProps | null
  hidden: boolean[]
  /** What the next confirmation answers, and every confirmation that was asked. */
  confirmAnswer: boolean
  confirms: string[]
  /** `cap.method` of every mutation the app sent, with its input. */
  mutations: { readonly key: string; readonly input: unknown }[]
  mutationAnswer: unknown
  back: (() => boolean) | null
}
interface PluginModule {
  readonly hostApi: unknown
  readonly default: React.ComponentType
}

function isPluginModule(value: unknown): value is PluginModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'default' in value &&
    typeof value.default === 'function' &&
    'hostApi' in value
  )
}

type TextProps = Readonly<Record<string, unknown>> & { readonly children?: React.ReactNode }
const TEXT_PROPS = ['title', 'subtitle', 'label', 'body', 'unit'] as const

/** A kit component nobody special-cased: its words and its children, so the markup can be read. */
function passthrough(name: string): React.FC<TextProps> {
  return function Fake(props) {
    const words = TEXT_PROPS.flatMap((key) => (typeof props[key] === 'string' ? [props[key]] : []))
    const value =
      typeof props.value === 'string' || typeof props.value === 'number'
        ? [String(props.value)]
        : []
    const status =
      name === 'StatusPill' && typeof props.status === 'string' ? [`pill:${props.status}`] : []
    const values = Array.isArray(props.values)
      ? props.values.filter((v): v is string => typeof v === 'string')
      : []
    const items = Array.isArray(props.items)
      ? props.items.flatMap((item: unknown) =>
          typeof item === 'object' && item !== null && 'label' in item && 'value' in item
            ? [`${String(item.label)}=${String(item.value)}`]
            : [],
        )
      : []
    const action =
      typeof props.action === 'object' && props.action !== null && 'label' in props.action
        ? [`action:${String(props.action.label)}`]
        : []
    const text = [...words, ...value, ...status, ...values, ...items, ...action].join(' | ')
    const onPress = props.onPress
    if (typeof onPress === 'function' && props.disabled !== true) {
      return React.createElement(
        'button',
        { 'data-kit': name, 'data-press': words[0] ?? '', onClick: () => void onPress() },
        text,
        props.children,
      )
    }
    return React.createElement(
      'div',
      { 'data-kit': name, 'data-disabled': props.disabled === true ? 'true' : undefined },
      text,
      props.children,
    )
  }
}

function fakeQuery(host: FakeHost, cap: string, method: string): FakeQuery {
  const refetch = async (): Promise<void> => undefined
  const key = `${cap}.${method}`
  if (!(key in host.answers))
    return { status: 'pending', data: undefined, error: null, isFetching: true, refetch }
  const answer = host.answers[key]
  if (answer instanceof Error)
    return {
      status: 'error',
      data: undefined,
      error: { message: answer.message },
      isFetching: false,
      refetch,
    }
  return { status: 'success', data: answer, error: null, isFetching: false, refetch }
}

function fakeKit(host: FakeHost): Readonly<Record<string, unknown>> {
  const fixed: Readonly<Record<string, unknown>> = {
    HOST_API: PLUGIN_HOST_API,
    useKitIsAdmin: () => host.isAdmin,
    KitScreenScroll: passthrough('ScrollView'),
    useHubUrl: () => (path: string) => `hub:${path}`,
    useAuthHeaders: () => (): Record<string, string> => ({ Authorization: 'Bearer test' }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitTheme: () => ({ colors: { warning: 'warning', foregroundMuted: 'muted' } }),
    useCapQuery: (cap: string, method: string) => fakeQuery(host, cap, method),
    useCapMutation: (cap: string, method: string) => ({
      isPending: false,
      mutateAsync: async (input: unknown): Promise<unknown> => {
        host.mutations.push({ key: `${cap}.${method}`, input })
        return host.mutationAnswer
      },
    }),
    useConfirm:
      () =>
      async (options: { readonly title: string }): Promise<boolean> => {
        host.confirms.push(options.title)
        return host.confirmAnswer
      },
    useNotice: () => (): void => undefined,
    useHostBack: (handler: () => boolean): void => {
      host.back = handler
    },
    SegmentedTabs: (props: {
      readonly options: readonly { readonly id: string; readonly label: string }[]
      readonly onChange: (id: string) => void
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'SegmentedTabs' },
        props.options.map((o) =>
          React.createElement(
            'button',
            { key: o.id, 'data-press': o.label, onClick: () => props.onChange(o.id) },
            o.label,
          ),
        ),
      ),
    useAppSectionsHidden: (hidden: boolean): void => {
      host.hidden.push(hidden)
    },
    AppSections: (props: FakeAppSectionsProps): null => {
      host.shell = props
      return null
    },
  }
  const made = new Map<string, unknown>()
  return new Proxy(fixed, {
    get(target, name) {
      if (typeof name !== 'string') return undefined
      if (name in target) return target[name]
      if (!made.has(name)) made.set(name, passthrough(name))
      return made.get(name)
    },
  })
}

const FAKE_RN: Readonly<Record<string, unknown>> = {
  View: passthrough('View'),
  Text: passthrough('Text'),
  ScrollView: passthrough('ScrollView'),
  Pressable: passthrough('Pressable'),
  StyleSheet: { create: <T>(styles: T): T => styles },
}

function mount(host: FakeHost): PluginModule {
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    'react-native': FAKE_RN,
    'expo-image': FAKE_EXPO_IMAGE,
    '@dominevo/viewer-kit': fakeKit(host),
  }
  const module: { exports: unknown } = { exports: {} }
  const load: unknown = new Function('require', 'module', 'exports', native())
  if (typeof load !== 'function') throw new Error('the bundle did not evaluate to a function')
  load(
    (id: string): unknown => {
      if (!(id in modules))
        throw new Error(`the bundle required a module the host does not offer: ${id}`)
      return modules[id]
    },
    module,
    module.exports,
  )
  if (!isPluginModule(module.exports))
    throw new Error('the bundle exports no default component and hostApi')
  return module.exports
}

function newHost(overrides: Partial<FakeHost> = {}): FakeHost {
  return {
    isAdmin: true,
    answers: {},
    shell: null,
    hidden: [],
    confirmAnswer: false,
    confirms: [],
    mutations: [],
    mutationAnswer: null,
    back: null,
    ...overrides,
  }
}

function shellOf(host: FakeHost): FakeAppSectionsProps {
  const plugin = mount(host)
  renderToStaticMarkup(React.createElement(plugin.default))
  if (host.shell === null) throw new Error('the app did not mount AppSections')
  return host.shell
}

function homeMarkup(host: FakeHost): string {
  const home = shellOf(host).sections.find((s) => s.id === 'home')
  if (home === undefined) throw new Error('no home section')
  return renderToStaticMarkup(home.render())
}

const ANSWERED: Answers = {
  'nodes.directory': RAW_DIRECTORY,
  'nodes.topology': [RAW_HUB, RAW_AGENT],
  'serverManagement.getServerPackageStatus': RAW_STATUS,
  'addons.listUpdates': [{ name: 'a', currentVersion: '1.0.0', latestVersion: '1.1.0' }],
  'storage.listLocations': RAW_LOCATIONS,
}

describe('the Admin app bundle', () => {
  it('requires only host modules and bundles no schema library', () => {
    const ids = [...native().matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1])
    expect(new Set(ids)).toEqual(
      new Set(['react', 'react-native', 'expo-image', '@dominevo/viewer-kit']),
    )
    expect(native()).not.toMatch(/ZodError|ZodType/)
  })
  it('has no let/const for Hermes', () => {
    expect(native()).not.toMatch(/(^|[^\w$.])(let|const)\s+[\w${[]/m)
  })
  it('exports the host API the hub declares for it', () => {
    expect(mount(newHost()).hostApi).toBe(PLUGIN_HOST_API)
  })
})

describe('the shell', () => {
  it('mounts the four sections in bar order, each with a translated label and an icon, plus Settings', () => {
    const shell = shellOf(newHost())
    expect(shell.sections.map((s) => s.id)).toEqual(['home', 'devices', 'integrations', 'system'])
    expect(shell.sections.map((s) => s.label)).toEqual([
      'Home',
      'Devices',
      'Integrations',
      'System',
    ])
    for (const section of shell.sections) expect(section.icon).not.toBe('')
    expect(shell.initial).toBe('home')
    expect(shell.stateKey).toBe('admin')
    expect(shell.settings?.render).toBeTypeOf('function')
  })
  it('every section is built: none draws the placeholder', () => {
    const shell = shellOf(newHost())
    for (const id of ['home', 'devices', 'integrations', 'system']) {
      const section = shell.sections.find((s) => s.id === id)
      expect(section, id).toBeDefined()
      expect(section === undefined ? '' : renderToStaticMarkup(section.render())).not.toContain(
        'Coming soon',
      )
    }
  })
  it('a person who is not an administrator gets a sentence, not the sections', () => {
    const host = newHost({ isAdmin: false })
    const markup = renderToStaticMarkup(React.createElement(mount(host).default))
    expect(host.shell).toBeNull()
    expect(markup).toContain('Administrators only')
  })
})

describe('Home', () => {
  it('draws skeletons while nothing has answered, and claims no verdict', () => {
    const markup = homeMarkup(newHost())
    expect(markup).toContain('data-kit="SkeletonBox"')
    expect(markup).toContain('pill:unknown')
    expect(markup).not.toContain('Nothing needs attention')
  })
  it('draws what the hub answered: counts, the crashed runner, the full disk, the updates', () => {
    const markup = homeMarkup(newHost({ answers: ANSWERED }))
    expect(markup).toContain('pill:failed')
    expect(markup).toContain('Nodes online | 2 / 3')
    expect(markup).toContain('Runners running | 1 / 2')
    expect(markup).toContain('Attic')
    expect(markup).toContain('Garage · crashed')
    expect(markup).toContain('Cold')
    expect(markup).toContain('Server 1.5.0 is available')
    expect(markup).toContain('1 addon update is available')
  })
  it('a failed read is a retry row for that part, and the parts that answered still draw', () => {
    const markup = homeMarkup(
      newHost({ answers: { ...ANSWERED, 'storage.listLocations': new Error('boom') } }),
    )
    expect(markup).toContain('Storage could not be read. Tap to retry.')
    expect(markup).toContain('Nodes online | 2 / 3')
    expect(markup).not.toContain('Nothing needs attention')
  })
  it('a hub that answered with no node counts zero, it does not stay a skeleton', () => {
    const host = newHost({
      answers: { ...ANSWERED, 'nodes.directory': { complete: true, nodes: [] } },
    })
    expect(homeMarkup(host)).toContain('Nodes online | 0 / 0')
  })
})

/** Home mounted in a real DOM, so rows and tabs can be pressed. */
interface MountedHome {
  readonly text: () => string
  readonly press: (label: string) => Promise<void>
  readonly has: (label: string) => boolean
  readonly unmount: () => void
}

function mountHome(host: FakeHost): MountedHome {
  const home = shellOf(host).sections.find((s) => s.id === 'home')
  if (home === undefined) throw new Error('no home section')
  const Home = (): React.ReactElement => home.render()
  const container = document.createElement('div')
  let root: Root | null = null
  act(() => {
    root = createRoot(container)
    root.render(React.createElement(Home))
  })
  const find = (label: string): HTMLButtonElement | null =>
    [...container.querySelectorAll('button')].find((b) => b.getAttribute('data-press') === label) ??
    null
  return {
    text: () => container.textContent ?? '',
    has: (label) => find(label) !== null,
    press: async (label) => {
      const button = find(label)
      if (button === null)
        throw new Error(`nothing to press named "${label}" in: ${container.textContent ?? ''}`)
      await act(async () => {
        button.click()
        await Promise.resolve()
      })
    },
    unmount: () => act(() => root?.unmount()),
  }
}

describe('Home, pressed', () => {
  const mounted: MountedHome[] = []
  afterAll(() => mounted.forEach((m) => m.unmount()))
  function open(host: FakeHost): MountedHome {
    const home = mountHome(host)
    mounted.push(home)
    return home
  }

  it('the Nodes tab lists every node, the hub first, with what the cluster walk measured', async () => {
    const home = open(newHost({ answers: ANSWERED }))
    await home.press('Nodes')
    const text = home.text()
    expect(text.indexOf('Hub')).toBeLessThan(text.indexOf('Garage'))
    expect(text).toContain('1.4.0')
    expect(text).toContain('CPU 32 %')
    expect(text).toContain('Attic')
  })
  it('the Nodes tab with no node is an empty state', async () => {
    const home = open(
      newHost({ answers: { ...ANSWERED, 'nodes.directory': { complete: true, nodes: [] } } }),
    )
    await home.press('Nodes')
    expect(home.text()).toContain('No nodes')
  })
  it('a node opens as a pushed screen: the selector hides, Back returns to Home', async () => {
    const host = newHost({ answers: ANSWERED })
    const home = open(host)
    await home.press('Nodes')
    expect(host.hidden).toEqual([])
    await home.press('Garage')
    expect(host.hidden.at(-1)).toBe(true)
    expect(home.text()).toContain('Running=1.4.0')
    expect(home.text()).toContain('Hostname=garage.local')
    expect(home.text()).toContain('detection')
    expect(home.text()).toContain('needs 4 GB free')
    await act(async () => {
      expect(host.back?.()).toBe(true)
    })
    expect(home.has('Nodes')).toBe(true)
  })
  it('an agent is asked by its node id, the hub with no node id', async () => {
    const host = newHost({
      answers: ANSWERED,
      confirmAnswer: true,
      mutationAnswer: { accepted: true, restarting: true, message: '' },
    })
    const home = open(host)
    await home.press('Nodes')
    await home.press('Garage')
    await home.press('Restart')
    expect(host.confirms).toEqual(['Restart Garage?'])
    expect(host.mutations).toEqual([
      { key: 'serverManagement.restartServer', input: { nodeId: 'agent-1' } },
    ])
  })
  it('a declined confirmation sends nothing', async () => {
    const host = newHost({ answers: ANSWERED, confirmAnswer: false })
    const home = open(host)
    await home.press('Nodes')
    await home.press('Hub')
    await home.press('Restart')
    await home.press('Update server to 1.5.0')
    expect(host.confirms).toEqual(['Restart Hub?', 'Update Hub to 1.5.0?'])
    expect(host.mutations).toEqual([])
  })
  it('a confirmed update is sent once and followed as a running job; the actions wait', async () => {
    const host = newHost({
      answers: ANSWERED,
      confirmAnswer: true,
      mutationAnswer: { accepted: true, restarting: true, message: '', targetVersion: '1.5.0' },
    })
    const home = open(host)
    await home.press('Nodes')
    await home.press('Hub')
    await home.press('Update server to 1.5.0')
    expect(host.mutations).toEqual([{ key: 'serverManagement.applyServerUpdate', input: {} }])
    expect(home.text()).toContain('Update Hub to 1.5.0')
    expect(home.text()).toContain('pill:updating')
    expect(home.has('Restart')).toBe(false)
  })
  it('an offline node offers no action and asks it nothing', async () => {
    const home = open(newHost({ answers: ANSWERED }))
    await home.press('Nodes')
    await home.press('Attic')
    expect(home.text()).toContain('This node is offline')
    expect(home.has('Restart')).toBe(false)
  })
})
