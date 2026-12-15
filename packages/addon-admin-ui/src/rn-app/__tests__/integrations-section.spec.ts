/**
 * The Integrations section of the built Admin app, against a fake host: the list (status, provider,
 * device count, search), one integration as a pushed screen (the error by name, its devices, its
 * settings through one Save, restart behind a confirmation, the connection test) and the catalogue a
 * new one is added from. The fake kit here draws the pieces this section presses and types into.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_HOST_API } from '../../server/admin-native-app'
import { FAKE_EXPO_IMAGE, rowTag, thumbAttrs } from './thumb-attrs.js'
import {
  RAW_DESCRIPTION,
  RAW_DEVICES,
  RAW_FORM,
  RAW_INSTANCE,
  RAW_INTEGRATIONS,
  RAW_TYPES,
} from './integrations-fixtures.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = mkdtempSync(join(tmpdir(), 'admin-app-integrations-'))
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

type Props = Readonly<Record<string, unknown>> & { readonly children?: React.ReactNode }
type Answers = Readonly<Record<string, unknown>>
type SecretChange =
  | { readonly kind: 'keep' }
  | { readonly kind: 'set'; readonly value: string }
  | { readonly kind: 'clear' }

interface FakeSection {
  readonly id: string
  readonly render: () => React.ReactElement
}
interface FakeShell {
  readonly sections: readonly FakeSection[]
}
interface FakeSheet {
  readonly title: string
  readonly note?: string
  readonly fields: readonly {
    readonly id: string
    readonly label: string
    readonly kind?: string
    readonly text?: string
    readonly validate?: (text: string) => string | null
    readonly options?: readonly {
      readonly value: string
      readonly label: string
    }[]
  }[]
  readonly values: Readonly<Record<string, string>>
  readonly onChange: (id: string, value: string) => void
  readonly onSecretChange: (id: string, change: SecretChange) => void
  readonly onSubmit: () => void
  readonly onCancel: () => void
}
interface SentCall {
  readonly key: string
  readonly input: unknown
}
interface FakeHost {
  /** `cap.method` → the answer; an absent key stays pending, an `Error` is a failed read. */
  answers: Answers
  /** `cap.method` → what the mutation answers; an `Error` is thrown. */
  mutationAnswers: Answers
  shell: FakeShell | null
  hidden: boolean[]
  confirmAnswer: boolean
  confirms: string[]
  notices: string[]
  mutations: SentCall[]
  /** Every read that was really sent (an `enabled: false` read is not). */
  reads: SentCall[]
  back: (() => boolean) | null
  /** The search field on screen, and the open sheet. */
  search: ((value: string) => void) | null
  sheet: FakeSheet | null
}

function newHost(overrides: Partial<FakeHost> = {}): FakeHost {
  return {
    answers: {},
    mutationAnswers: {},
    shell: null,
    hidden: [],
    confirmAnswer: false,
    confirms: [],
    notices: [],
    mutations: [],
    reads: [],
    back: null,
    search: null,
    sheet: null,
    ...overrides,
  }
}

const TEXT_PROPS = ['title', 'subtitle', 'label', 'body', 'statusLabel'] as const

function labelsOf(list: unknown): readonly string[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((item: unknown) => {
    if (typeof item === 'string') return [item]
    if (typeof item !== 'object' || item === null || !('label' in item)) return []
    const value = 'value' in item ? `=${String(item.value)}` : ''
    return [`${String(item.label)}${value}`]
  })
}

function isPressAction(
  value: unknown,
): value is { readonly label: string; readonly onPress: () => void } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'label' in value &&
    typeof value.label === 'string' &&
    'onPress' in value &&
    typeof value.onPress === 'function'
  )
}

function pressButton(label: string, onPress: () => void, key?: string): React.ReactElement {
  return React.createElement(
    'button',
    { key, 'data-press': label, onClick: () => onPress() },
    label,
  )
}

/** A kit component drawn as its words, its lists and what can be pressed on it. */
function passthrough(name: string): React.FC<Props> {
  return function Fake(props) {
    const words = TEXT_PROPS.flatMap((key) => (typeof props[key] === 'string' ? [props[key]] : []))
    const pill =
      name === 'StatusPill' && typeof props.status === 'string' ? [`pill:${props.status}`] : []
    const text = [
      ...words,
      ...pill,
      ...labelsOf(props.values),
      ...labelsOf(props.items),
      ...labelsOf(props.badges),
    ].join(' | ')
    const extras: React.ReactNode[] = []
    if (React.isValidElement(props.trailing)) extras.push(props.trailing)
    if (React.isValidElement(props.logo)) extras.push(props.logo)
    if (isPressAction(props.action))
      extras.push(pressButton(props.action.label, props.action.onPress, 'action'))
    if (Array.isArray(props.actions)) {
      for (const action of props.actions) {
        if (isPressAction(action))
          extras.push(pressButton(action.label, action.onPress, action.label))
      }
    }
    const onBack = props.onBack
    if (typeof onBack === 'function') extras.push(pressButton('Back', () => void onBack(), 'back'))
    const onPress = props.onPress
    const pressable = typeof onPress === 'function' && props.disabled !== true
    return React.createElement(
      'div',
      { 'data-kit': name, 'data-row': words[0] ?? '', ...thumbAttrs(props.thumbnail) },
      pressable ? pressButton(words[0] ?? '', () => void onPress(), 'press') : null,
      ` ${text} `,
      ...extras.map((extra, i) => React.createElement(React.Fragment, { key: i }, extra)),
      props.children,
    )
  }
}

interface QueryOpts {
  readonly enabled?: boolean
}

function fakeKit(host: FakeHost): Readonly<Record<string, unknown>> {
  const refetch = async (): Promise<void> => undefined
  const mutate = async (cap: string, method: string, input: unknown): Promise<unknown> => {
    const key = `${cap}.${method}`
    host.mutations.push({ key, input })
    const answer = host.mutationAnswers[key] ?? null
    if (answer instanceof Error) throw answer
    return answer
  }
  // One client for the life of the host, as the kit gives: a hook that depends on it stays stable.
  const client = { mutate }
  const fixed: Readonly<Record<string, unknown>> = {
    HOST_API: PLUGIN_HOST_API,
    useKitIsAdmin: () => true,
    KitScreenScroll: passthrough('ScrollView'),
    useHubUrl: () => (path: string) => `hub:${path}`,
    useAuthHeaders: () => (): Record<string, string> => ({ Authorization: 'Bearer test' }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitTheme: () => ({ colors: { warning: 'warning', foregroundMuted: 'muted' } }),
    useCapQuery: (cap: string, method: string, input: unknown, opts?: QueryOpts) => {
      const key = `${cap}.${method}`
      if (opts?.enabled === false)
        return { status: 'pending', data: undefined, error: null, isFetching: false, refetch }
      host.reads.push({ key, input })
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
    },
    useCapMutation: (cap: string, method: string) => ({
      isPending: false,
      mutateAsync: (input: unknown): Promise<unknown> => mutate(cap, method, input),
    }),
    useCapClient: () => client,
    useConfirm:
      () =>
      async (options: { readonly title: string }): Promise<boolean> => {
        host.confirms.push(options.title)
        return host.confirmAnswer
      },
    useNotice:
      () =>
      (notice: { readonly title: string }): void => {
        host.notices.push(notice.title)
      },
    useHostBack: (handler: () => boolean): void => {
      host.back = handler
    },
    useAppSectionsHidden: (hidden: boolean): void => {
      host.hidden.push(hidden)
    },
    AppSections: (props: FakeShell): null => {
      host.shell = props
      return null
    },
    SearchField: (props: {
      readonly onChange: (value: string) => void
      readonly value: string
    }) => {
      host.search = props.onChange
      return React.createElement('div', { 'data-kit': 'SearchField' }, `search:${props.value}`)
    },
    FormSheet: (props: FakeSheet & { readonly visible: boolean }) => {
      host.sheet = props.visible ? props : null
      // An unmounted sheet is a closed sheet.
      React.useEffect(
        () => () => {
          host.sheet = null
        },
        [],
      )
      if (!props.visible) return null
      return React.createElement(
        'div',
        { 'data-kit': 'FormSheet' },
        `sheet:${props.title} fields:${props.fields.map((f) => f.label).join(',')}`,
      )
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

interface PluginModule {
  readonly default: React.ComponentType
}

function isPluginModule(value: unknown): value is PluginModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'default' in value &&
    typeof value.default === 'function'
  )
}

function sectionOf(host: FakeHost): FakeSection {
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    'react-native': FAKE_RN,
    'expo-image': FAKE_EXPO_IMAGE,
    '@dominevo/viewer-kit': fakeKit(host),
  }
  const module: { exports: unknown } = { exports: {} }
  const load: unknown = new Function('require', 'module', 'exports', native())
  if (typeof load !== 'function') throw new Error('the bundle did not evaluate to a function')
  load((id: string): unknown => modules[id], module, module.exports)
  if (!isPluginModule(module.exports)) throw new Error('the bundle exports no default component')
  renderToStaticMarkup(React.createElement(module.exports.default))
  const section = host.shell?.sections.find((s) => s.id === 'integrations')
  if (section === undefined) throw new Error('no integrations section')
  return section
}

interface Mounted {
  readonly text: () => string
  readonly html: () => string
  /** The words of the one row titled `title`. */
  readonly row: (title: string) => string
  readonly has: (label: string) => boolean
  readonly press: (label: string) => Promise<void>
  readonly search: (value: string) => void
  /** Runs something of the open sheet (typing, Submit) and lets its promise settle. */
  readonly inSheet: (run: (sheet: FakeSheet) => void) => Promise<void>
  readonly count: (kit: string) => number
}

const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
})

function mountSection(host: FakeHost): Mounted {
  const section = sectionOf(host)
  const Section = (): React.ReactElement => section.render()
  const container = document.createElement('div')
  act(() => {
    const root = createRoot(container)
    roots.push(root)
    root.render(React.createElement(Section))
  })
  const find = (label: string): HTMLButtonElement | null =>
    [...container.querySelectorAll('button')].find((b) => b.getAttribute('data-press') === label) ??
    null
  const settle = async (run: () => void): Promise<void> => {
    await act(async () => {
      run()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }
  return {
    text: () => container.textContent ?? '',
    html: () => container.innerHTML,
    row: (title) => {
      const rows = [...container.querySelectorAll('[data-kit="DataListRow"]')].filter(
        (el) => el.getAttribute('data-row') === title,
      )
      if (rows.length !== 1)
        throw new Error(
          `${String(rows.length)} rows titled "${title}" in: ${container.textContent ?? ''}`,
        )
      return rows[0]?.textContent ?? ''
    },
    has: (label) => find(label) !== null,
    press: async (label) => {
      const button = find(label)
      if (button === null)
        throw new Error(`nothing to press named "${label}" in: ${container.textContent ?? ''}`)
      await settle(() => button.click())
    },
    search: (value) => {
      const type = host.search
      if (type === null) throw new Error('no search field on screen')
      act(() => type(value))
    },
    inSheet: async (run) => {
      const sheet = host.sheet
      if (sheet === null) throw new Error('no sheet is open')
      await settle(() => run(sheet))
    },
    count: (kit) => container.querySelectorAll(`[data-kit="${kit}"]`).length,
  }
}

const LISTED: Answers = {
  'integrations.list': RAW_INTEGRATIONS,
  'integrations.getAvailableTypes': RAW_TYPES,
  'deviceManager.listAll': RAW_DEVICES,
}
const ANSWERED: Answers = {
  ...LISTED,
  'integrationInstances.getInstance': RAW_INSTANCE,
  'integrationInstances.describe': RAW_DESCRIPTION,
  'integrationInstances.instanceFormSchema': RAW_FORM,
}
const sent = (host: FakeHost, key: string): readonly unknown[] =>
  host.mutations.filter((m) => m.key === key).map((m) => m.input)

describe('the Integrations list', () => {
  it('shows every instance with its status, its provider and its device count', () => {
    const screen = mountSection(newHost({ answers: LISTED }))
    const garage = screen.row('Garage recorder')
    expect(garage).toContain('Cameras')
    // The recorder, its camera, and the camera from before devices named their integration.
    expect(garage).toContain('3 devices')
    expect(garage).toContain('pill:online')
    expect(screen.row('Standalone cameras')).toContain('pill:offline')
    expect(screen.row('Standalone cameras')).toContain('0 devices')
    const bridge = screen.row('Éclair bridge')
    expect(bridge).toContain('pill:failed')
    // A container's entity is not a device of its own.
    expect(bridge).toContain('1 device')
    expect(bridge).not.toContain('1 devices')
  })

  it('claims no device count while the device list has not answered', () => {
    const { 'deviceManager.listAll': _fleet, ...rest } = LISTED
    const screen = mountSection(newHost({ answers: rest }))
    expect(screen.row('Garage recorder')).not.toMatch(/device/)
  })

  it('draws the logo of an addon that declares an icon file, asked with the session, and guesses no other', () => {
    const addons = [
      { manifest: { id: 'provider-cam', icon: 'assets/icon.svg' } },
      { manifest: { id: 'provider-hub', icon: 'network' } },
    ]
    const html = mountSection(newHost({ answers: { ...LISTED, 'addons.list': addons } })).html()
    const garage = rowTag(html, 'Garage recorder')
    expect(garage).toContain('data-logo="hub:/api/addon-assets/provider-cam/assets/icon.svg"')
    expect(garage).toContain('data-auth="Bearer test"')
    // An SVG is named as one: a phone's image decoder draws it only when told.
    expect(garage).toContain('data-media="image/svg+xml"')
    // An icon NAME is not a file: no address is made up for it, the glyph stands in.
    const bridge = rowTag(html, 'Éclair bridge')
    expect(bridge).not.toContain('data-logo')
    expect(bridge).toContain('data-glyph="plug"')
  })

  it('a raster logo is left to the host default: no media type is named', () => {
    const addons = [{ manifest: { id: 'provider-cam', icon: 'assets/icon.png' } }]
    const html = mountSection(newHost({ answers: { ...LISTED, 'addons.list': addons } })).html()
    const garage = rowTag(html, 'Garage recorder')
    expect(garage).toContain('data-logo="hub:/api/addon-assets/provider-cam/assets/icon.png"')
    expect(garage).not.toContain('data-media')
  })

  it('the detail toolbar carries the same logo, asked with the session; none when none is declared', async () => {
    const addons = [{ manifest: { id: 'provider-cam', icon: 'assets/icon.svg' } }]
    const screen = mountSection(newHost({ answers: { ...ANSWERED, 'addons.list': addons } }))
    expect(screen.html()).not.toContain('data-toolbar-logo')
    await screen.press('Garage recorder')
    expect(screen.html()).toContain(
      'data-toolbar-logo="hub:/api/addon-assets/provider-cam/assets/icon.svg"',
    )
    expect(screen.html()).toContain('data-toolbar-auth="Bearer test"')
    expect(screen.html()).toContain('data-fit="contain"')
    const plain = mountSection(newHost({ answers: ANSWERED }))
    await plain.press('Garage recorder')
    expect(plain.html()).not.toContain('data-toolbar-logo')
  })

  it('draws the glyph, and asks for no image, while the addon list has not answered', () => {
    const html = mountSection(newHost({ answers: LISTED })).html()
    expect(html).not.toContain('data-logo')
    expect(rowTag(html, 'Garage recorder')).toContain('data-glyph="plug"')
  })

  it('is a skeleton until the hub answers, never an empty list', () => {
    const screen = mountSection(newHost())
    expect(screen.count('SkeletonBox')).toBeGreaterThan(0)
    expect(screen.text()).not.toContain('No integrations')
  })

  it('a failed read says so and offers Retry', () => {
    const host = newHost({ answers: { ...LISTED, 'integrations.list': new Error('hub away') } })
    const screen = mountSection(host)
    expect(screen.text()).toContain('hub away')
    expect(screen.has('Retry')).toBe(true)
    expect(screen.text()).not.toContain('No integrations')
  })

  it('a hub with no integration says so and offers to add one', async () => {
    const screen = mountSection(newHost({ answers: { ...LISTED, 'integrations.list': [] } }))
    expect(screen.text()).toContain('No integrations')
    await screen.press('Add integration')
    expect(screen.text()).toContain('Add from this app')
  })

  it('searches by instance name, without accents, and by provider', async () => {
    const screen = mountSection(newHost({ answers: LISTED }))
    screen.search('eclair')
    expect(screen.text()).toContain('Éclair bridge')
    expect(screen.text()).not.toContain('Garage recorder')
    screen.search('cameras')
    expect(screen.text()).toContain('Garage recorder')
    expect(screen.text()).not.toContain('Éclair bridge')
    screen.search('zzz')
    expect(screen.text()).toContain('No integration matches')
    await screen.press('Clear search')
    expect(screen.text()).toContain('Garage recorder')
  })
})

describe('one integration', () => {
  it('opens as a pushed screen and Back returns to the list', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    expect(host.hidden.at(-1)).toBe(true)
    expect(screen.text()).toContain('Actions')
    act(() => {
      expect(host.back?.()).toBe(true)
    })
    expect(screen.text()).toContain('Standalone cameras')
    expect(screen.text()).not.toContain('Actions')
  })

  it('names the error in the provider words, and asks the provider by its addon', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    expect(screen.text()).toContain('pill:failed')
    expect(screen.text()).toContain('The integration reports an error.')
    expect(screen.text()).toContain('The recorder refused the password')
    expect(host.reads).toContainEqual({
      key: 'integrationInstances.getInstance',
      input: { addonId: 'provider-cam', id: 'int_1' },
    })
  })

  it('lists its devices as rows that open nothing', async () => {
    const screen = mountSection(newHost({ answers: ANSWERED }))
    await screen.press('Garage recorder')
    expect(screen.row('Driveway')).toContain('Offline')
    expect(screen.row('Recorder')).toContain('Online')
    expect(screen.row('Old camera')).toContain('Online')
    expect(screen.text()).not.toContain('Stray')
    expect(screen.has('Driveway')).toBe(false)
  })

  it('a provider that is down is not asked, and the screen says what comes back', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Éclair bridge')
    expect(screen.text()).toContain('The Bridge addon crashed.')
    expect(screen.text()).toContain('come back when the addon runs')
    expect(host.reads.some((r) => r.key.startsWith('integrationInstances.'))).toBe(false)
    expect(screen.has('Edit settings')).toBe(false)
    expect(screen.has('Test connection')).toBe(false)
    expect(screen.has('Restart')).toBe(true)
  })

  it('restarts the provider addon only after the confirmation', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Restart')
    expect(host.confirms).toEqual(['Restart Garage recorder?'])
    expect(host.mutations).toEqual([])
    host.confirmAnswer = true
    await screen.press('Restart')
    expect(sent(host, 'addons.restartAddon')).toEqual([{ addonId: 'provider-cam' }])
  })

  it('tests the connection with the stored settings and says what the remote answered', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: {
        'integrationInstances.testInstance': { success: false, status: 'rejected', error: 'bad' },
      },
    })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Test connection')
    expect(sent(host, 'integrationInstances.testInstance')).toEqual([
      { addonId: 'provider-cam', id: 'int_1', values: {} },
    ])
    expect(host.notices).toEqual(['Garage recorder refused the connection'])
  })

  it('offers no test for a provider that declares none', async () => {
    const host = newHost({
      answers: {
        ...ANSWERED,
        'integrationInstances.describe': { ...RAW_DESCRIPTION, canTest: false },
      },
    })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    expect(screen.has('Restart')).toBe(true)
    expect(screen.has('Test connection')).toBe(false)
  })

  it('edits its settings in a draft: nothing is written before Save, and Save sends only what changed', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    // The tag list is a setting the sheet cannot draw: it is named, not hidden.
    expect(screen.text()).toContain('1 setting of this integration is not in this app: Labels.')
    await screen.press('Edit settings')
    expect(host.sheet?.fields.map((f) => f.label)).toEqual([
      'Name',
      'Host',
      'Port',
      'Password',
      'Use TLS',
      'Transport',
      'Notes',
      'Token',
    ])
    // The sheet says what it leaves out, and draws the switch and the choice as what they are.
    expect(host.sheet?.note).toBe('1 setting of this integration is not in this app: Labels.')
    expect(host.sheet?.fields.find((f) => f.id === 'secure')?.kind).toBe('boolean')
    expect(host.sheet?.values.secure).toBe('true')
    const transport = host.sheet?.fields.find((f) => f.id === 'transport')
    expect([transport?.kind, transport?.options]).toEqual([
      'select',
      [
        { value: 'tcp', label: 'TCP' },
        { value: 'udp', label: 'UDP' },
      ],
    ])
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.9'))
    await screen.inSheet((sheet) => sheet.onSecretChange('password', { kind: 'set', value: 'new' }))
    expect(host.mutations).toEqual([])
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(sent(host, 'integrationInstances.updateInstance')).toEqual([
      { addonId: 'provider-cam', id: 'int_1', values: { host: '10.0.0.9', password: 'new' } },
    ])
    expect(host.sheet).toBeNull()
  })

  it('Cancel drops the draft, and an untouched Save writes nothing', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Edit settings')
    await screen.inSheet((sheet) => sheet.onChange('host', 'typed'))
    await screen.inSheet((sheet) => sheet.onCancel())
    expect(host.sheet).toBeNull()
    await screen.press('Edit settings')
    expect(host.sheet?.values.host).toBe('10.0.0.5')
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
  })

  it('never gives the sheet a stored secret', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Edit settings')
    expect(JSON.stringify(host.sheet?.values)).not.toContain('ref')
    expect(host.sheet?.values.password ?? '').toBe('')
    expect(screen.text()).not.toContain('$secret')
  })

  it('a refused Save keeps the sheet open and says why', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: { 'integrationInstances.updateInstance': new Error('refused') },
    })
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Edit settings')
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.9'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.notices).toEqual(['Garage recorder was not saved'])
    expect(host.sheet?.values.host).toBe('10.0.0.9')
  })
})

describe("the rules of an integration's form", () => {
  const hostField = { type: 'text', key: 'host', label: 'Host', required: true }
  function formWith(field: Readonly<Record<string, unknown>>): Answers {
    const fields = RAW_FORM.sections[0]?.fields.map((f) =>
      'key' in f && f.key === field.key ? field : f,
    )
    return {
      ...ANSWERED,
      'integrationInstances.instanceFormSchema': {
        sections: [{ ...RAW_FORM.sections[0], fields }],
      },
    }
  }
  const editing = async (host: FakeHost): Promise<Mounted> => {
    const screen = mountSection(host)
    await screen.press('Garage recorder')
    await screen.press('Edit settings')
    return screen
  }

  it('a stored choice older than the option list does not stop a Save of another field', async () => {
    const host = newHost({
      answers: {
        ...ANSWERED,
        'integrationInstances.getInstance': {
          ...RAW_INSTANCE,
          formValues: { ...RAW_INSTANCE.formValues, transport: 'serial' },
        },
      },
    })
    const screen = await editing(host)
    expect(host.sheet?.values.transport).toBe('serial')
    expect(host.sheet?.fields.find((f) => f.id === 'transport')?.validate?.('serial')).toBeNull()
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.9'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(sent(host, 'integrationInstances.updateInstance')).toEqual([
      { addonId: 'provider-cam', id: 'int_1', values: { host: '10.0.0.9' } },
    ])
  })

  it("a text longer than the form allows is refused in the form's words, and not sent", async () => {
    const host = newHost({ answers: formWith({ ...hostField, maxLength: 8 }) })
    const screen = await editing(host)
    const validate = host.sheet?.fields.find((f) => f.id === 'host')?.validate
    expect(validate?.('10.0.0.200')).toBe('At most 8 characters')
    expect(validate?.('10.0.0.9')).toBeNull()
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.200'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
    expect(host.sheet?.values.host).toBe('10.0.0.200')
  })

  it('a number outside its bounds is refused in words that name the bound', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = await editing(host)
    const validate = host.sheet?.fields.find((f) => f.id === 'port')?.validate
    expect([validate?.('0'), validate?.('70000'), validate?.('44x')]).toEqual([
      'At least 1',
      'At most 65535',
      'Enter a number',
    ])
    await screen.inSheet((sheet) => sheet.onChange('port', '70000'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
  })

  it('a field the form makes read-only is a line of text, and typing into it writes nothing', async () => {
    const host = newHost({ answers: formWith({ ...hostField, readonlyField: true }) })
    const screen = await editing(host)
    const drawn = host.sheet?.fields.find((f) => f.id === 'host')
    expect([drawn?.kind, drawn?.text]).toEqual(['note', 'Host: 10.0.0.5'])
    expect(host.sheet?.values.host).toBeUndefined()
    // An older host draws a note as a text field.
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.9'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
  })

  it('a switch typed as free text by an older host is never sent as text', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = await editing(host)
    expect(host.sheet?.fields.find((f) => f.id === 'secure')?.validate?.('yes')).toBe(
      'Enter true or false',
    )
    await screen.inSheet((sheet) => sheet.onChange('secure', 'yes'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
    await screen.inSheet((sheet) => sheet.onChange('secure', 'false'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(sent(host, 'integrationInstances.updateInstance')).toEqual([
      { addonId: 'provider-cam', id: 'int_1', values: { secure: false } },
    ])
  })

  it('a rename is saved with the settings, in the one call', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = await editing(host)
    await screen.inSheet((sheet) => sheet.onChange('instance:name', 'Garage NVR'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(sent(host, 'integrationInstances.updateInstance')).toEqual([
      { addonId: 'provider-cam', id: 'int_1', name: 'Garage NVR', values: {} },
    ])
  })
})

describe('adding an integration', () => {
  const open = async (host: FakeHost): Promise<Mounted> => {
    const screen = mountSection(host)
    await screen.press('Add integration')
    return screen
  }

  it('lists every provider with what picking it does, whatever it can do here', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = await open(host)
    expect(host.hidden.at(-1)).toBe(true)
    expect(screen.row('Cameras')).toContain('Asks for its settings')
    expect(screen.row('Streams')).toContain('Needs no settings')
    expect(screen.row('Bridge')).toContain('Already set up')
    expect(screen.row('Cloud home')).toContain('Links an account in a browser')
    expect(screen.has('Cloud home')).toBe(false)
  })

  it('a provider that already holds its one instance opens that instance', async () => {
    const screen = await open(newHost({ answers: ANSWERED }))
    await screen.press('Bridge')
    expect(screen.text()).toContain('The Bridge addon crashed.')
  })

  it('creates from the provider form, sending what was typed, and opens what was made', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: { 'integrationInstances.createInstance': { id: 'int_2' } },
    })
    const screen = await open(host)
    await screen.press('Cameras')
    expect(host.reads).toContainEqual({
      key: 'integrationInstances.instanceFormSchema',
      input: { addonId: 'provider-cam', id: null, mode: 'account' },
    })
    expect(host.sheet?.title).toBe('Add Cameras')
    expect(host.sheet?.values['instance:name']).toBe('Cameras')
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.7'))
    await screen.inSheet((sheet) => sheet.onSecretChange('password', { kind: 'set', value: 'pw' }))
    expect(host.mutations).toEqual([])
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(sent(host, 'integrationInstances.createInstance')).toEqual([
      {
        addonId: 'provider-cam',
        name: 'Cameras',
        values: {
          host: '10.0.0.7',
          port: 443,
          password: 'pw',
          secure: true,
          transport: 'tcp',
        },
      },
    ])
    // The created integration is on screen, not a closed sheet over nothing.
    expect(screen.text()).toContain('Standalone cameras')
    expect(screen.text()).toContain('Actions')
  })

  it('a refused create keeps the sheet and what was typed', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: { 'integrationInstances.createInstance': new Error('no route') },
    })
    const screen = await open(host)
    await screen.press('Cameras')
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.7'))
    await screen.inSheet((sheet) => sheet.onSecretChange('password', { kind: 'set', value: 'pw' }))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.notices).toEqual(['Cameras was not added'])
    expect(host.sheet?.values.host).toBe('10.0.0.7')
  })

  it('a create with a required field left empty sends nothing, even past a host that let Submit through', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: { 'integrationInstances.createInstance': { id: 'int_2' } },
    })
    const screen = await open(host)
    await screen.press('Cameras')
    // The password is required and was never typed.
    await screen.inSheet((sheet) => sheet.onChange('host', '10.0.0.7'))
    await screen.inSheet((sheet) => sheet.onSubmit())
    expect(host.mutations).toEqual([])
    expect(host.sheet?.title).toBe('Add Cameras')
  })

  it('Back from a provider form returns to the catalogue, not out of the section', async () => {
    const host = newHost({ answers: ANSWERED })
    const screen = await open(host)
    await screen.press('Cameras')
    act(() => {
      host.back?.()
    })
    expect(screen.text()).toContain('Add from this app')
  })

  it('a form that needs a choice the sheet cannot draw is refused by name, not half-drawn', async () => {
    const required = {
      sections: [
        {
          id: 's',
          title: 'S',
          fields: [
            {
              type: 'device-select',
              key: 'region',
              label: 'Region',
              required: true,
            },
          ],
        },
      ],
    }
    const host = newHost({
      answers: { ...ANSWERED, 'integrationInstances.instanceFormSchema': required },
    })
    const screen = await open(host)
    await screen.press('Cameras')
    expect(screen.text()).toContain('Cameras cannot be added from this app')
    expect(screen.text()).toContain('Region')
    expect(host.sheet).toBeNull()
  })

  it('a provider that needs no settings is created on confirmation only', async () => {
    const host = newHost({
      answers: ANSWERED,
      mutationAnswers: { 'integrationInstances.createInstance': { id: 'int_1' } },
    })
    const screen = await open(host)
    await screen.press('Streams')
    expect(host.confirms).toEqual(['Add Streams?'])
    expect(host.mutations).toEqual([])
    host.confirmAnswer = true
    await screen.press('Streams')
    expect(sent(host, 'integrationInstances.createInstance')).toEqual([
      { addonId: 'provider-rtsp', name: 'Streams', values: {} },
    ])
    expect(screen.text()).toContain('Actions')
  })
})
