/**
 * The System section of the built Admin app against a fake host: what each tab draws from what the hub
 * answered, which read and which write every press sends, and what is never offered or shown.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_HOST_API } from '../../server/admin-native-app'
import { FAKE_EXPO_IMAGE, rowTag, thumbAttrs } from './thumb-attrs.js'
import {
  RAW_ADDONS,
  RAW_ADDON_UPDATES,
  RAW_CATALOG,
  RAW_LOG_PAGE,
  RAW_PLACEMENT,
  RAW_ROLE_OVERRIDES,
  RAW_SESSIONS,
  RAW_SETTINGS_INDEX,
  RAW_USERS,
} from './system-fixtures.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = mkdtempSync(join(tmpdir(), 'admin-app-system-'))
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

type Answers = Readonly<Record<string, unknown>>
interface Sent {
  readonly key: string
  readonly input: unknown
}
interface FakeHost {
  /** `cap.method` → the answer; absent stays pending, an `Error` is a failed read. */
  answers: Answers
  /** Every enabled read the app asked, with its input. */
  reads: Sent[]
  confirmAnswer: boolean
  confirms: string[]
  mutations: Sent[]
  /** `cap.method` → what the write answers; an `Error` is thrown. */
  mutationAnswers: Answers
  hidden: boolean[]
  back: (() => boolean) | null
  render: (() => React.ReactElement) | null
}

type Props = Readonly<Record<string, unknown>> & {
  readonly children?: React.ReactNode
}
const TEXT_PROPS = ['title', 'subtitle', 'label', 'body', 'description', 'placeholder'] as const

function labelsOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) =>
    typeof item === 'string'
      ? [item]
      : typeof item === 'object' && item !== null && 'label' in item
        ? [String(item.label)]
        : [],
  )
}

function pressables(value: unknown, kind: string): React.ReactElement[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null || !('label' in item) || !('onPress' in item)) {
      return []
    }
    const { label, onPress } = item
    if (typeof onPress !== 'function') return []
    return [
      React.createElement(
        'button',
        {
          key: `${kind}:${String(label)}`,
          'data-press': String(label),
          onClick: () => void onPress(),
        },
        `${kind}:${String(label)}`,
      ),
    ]
  })
}

/** A kit component: its words, its children, and a button for everything it lets a person press. */
function passthrough(name: string): React.FC<Props> {
  return function Fake(props) {
    const words = TEXT_PROPS.flatMap((key) => (typeof props[key] === 'string' ? [props[key]] : []))
    const status = typeof props.status === 'string' ? [`status:${props.status}`] : []
    const code = typeof props.code === 'string' ? [props.code] : []
    const state =
      typeof props.state === 'object' && props.state !== null && 'kind' in props.state
        ? [`job:${String(props.state.kind)}`]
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
    const text = [
      ...words,
      ...status,
      ...code,
      ...state,
      ...labelsOf(props.values),
      ...labelsOf(props.badges).map((b) => `badge:${b}`),
      ...items,
      ...action,
    ].join(' | ')
    const extra = [...pressables(props.menu, 'menu'), ...pressables(props.actions, 'toolbar')]
    const onPress = props.onPress
    const pressable = typeof onPress === 'function' && props.disabled !== true
    return React.createElement(
      'div',
      { 'data-kit': name, ...thumbAttrs(props.thumbnail) },
      pressable
        ? React.createElement(
            'button',
            { 'data-press': words[0] ?? '', onClick: () => void onPress() },
            text,
          )
        : text,
      extra,
      props.children,
    )
  }
}

interface FormField {
  readonly id: string
  readonly label: string
  readonly kind?: string
}
interface FormProps {
  readonly visible: boolean
  readonly title: string
  readonly fields: readonly FormField[]
  readonly values: Readonly<Record<string, string>>
  readonly serverErrors?: Readonly<Record<string, string>>
  readonly onChange: (id: string, value: string) => void
  readonly onSecretChange?: (id: string, change: unknown) => void
  readonly submitLabel?: string
  readonly onSubmit: () => void
}

/** The form sheet: an input per field (a secret's value is never drawn), the errors, and Submit. */
function FakeFormSheet(props: FormProps): React.ReactElement | null {
  if (!props.visible) return null
  return React.createElement(
    'div',
    { 'data-kit': 'FormSheet' },
    props.title,
    props.fields.map((field) =>
      React.createElement('input', {
        key: field.id,
        'data-field': field.id,
        'data-secret': field.kind === 'secret' ? 'true' : 'false',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          field.kind === 'secret'
            ? props.onSecretChange?.(field.id, {
                kind: 'set',
                value: event.target.value,
              })
            : props.onChange(field.id, event.target.value),
      }),
    ),
    Object.values(props.serverErrors ?? {}).map((e) => `error:${e}`),
    React.createElement(
      'button',
      { 'data-press': props.submitLabel ?? 'Submit', onClick: props.onSubmit },
      props.submitLabel,
    ),
  )
}

interface LogProps {
  readonly lines: readonly {
    readonly id: string
    readonly message: string
    readonly scope?: string
  }[]
  readonly level?: string
  readonly onLevelChange?: (level: string) => void
  readonly empty?: React.ReactNode
}
function FakeLogView(props: LogProps): React.ReactElement {
  return React.createElement(
    'div',
    { 'data-kit': 'LogView' },
    `level:${props.level ?? ''}`,
    React.createElement(
      'button',
      {
        'data-press': 'level:warn',
        onClick: () => props.onLevelChange?.('warn'),
      },
      'warn',
    ),
    props.lines.length === 0
      ? props.empty
      : props.lines.map((l) => `[${l.scope ?? ''}] ${l.message};`),
  )
}

interface SelectProps {
  readonly label: string
  readonly options: readonly {
    readonly value: string
    readonly label: string
  }[]
  readonly onChange: (value: string) => void
}
function FakeSelectRow(props: SelectProps): React.ReactElement {
  return React.createElement(
    'div',
    { 'data-kit': 'SelectRow' },
    props.label,
    props.options.map((o) =>
      React.createElement(
        'button',
        {
          key: o.value,
          'data-press': `pick:${o.label}`,
          onClick: () => props.onChange(o.value),
        },
        o.label,
      ),
    ),
  )
}

interface SearchProps {
  readonly placeholder?: string
  readonly onChange: (value: string) => void
}
function FakeSearchField(props: SearchProps): React.ReactElement {
  return React.createElement('input', {
    'data-field': props.placeholder ?? 'search',
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onChange(event.target.value),
  })
}

function fakeKit(host: FakeHost): Readonly<Record<string, unknown>> {
  const refetch = async (): Promise<void> => undefined
  const fixed: Readonly<Record<string, unknown>> = {
    HOST_API: PLUGIN_HOST_API,
    KEEP_SECRET: { kind: 'keep' },
    useKitIsAdmin: () => true,
    KitScreenScroll: passthrough('ScrollView'),
    useHubUrl: () => (path: string) => `hub:${path}`,
    useAuthHeaders: () => (): Record<string, string> => ({ Authorization: 'Bearer test' }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitTheme: () => ({
      colors: { warning: 'warning', foregroundMuted: 'muted' },
    }),
    useT: () => (_key: string, fallback: string) => fallback,
    matchesQuery: (text: string, query: string) =>
      text.toLowerCase().includes(query.trim().toLowerCase()),
    useCapQuery: (
      cap: string,
      method: string,
      input: unknown,
      opts?: { readonly enabled?: boolean },
    ) => {
      const key = `${cap}.${method}`
      const pending = {
        status: 'pending',
        data: undefined,
        error: null,
        isFetching: true,
        refetch,
      }
      if (opts?.enabled === false) return { ...pending, isFetching: false }
      host.reads.push({ key, input })
      if (!(key in host.answers)) return pending
      const answer = host.answers[key]
      return answer instanceof Error
        ? {
            status: 'error',
            data: undefined,
            error: { message: answer.message },
            isFetching: false,
            refetch,
          }
        : {
            status: 'success',
            data: answer,
            error: null,
            isFetching: false,
            refetch,
          }
    },
    useCapMutation: (cap: string, method: string) => ({
      isPending: false,
      mutateAsync: async (input: unknown): Promise<unknown> => {
        const key = `${cap}.${method}`
        host.mutations.push({ key, input })
        const answer = host.mutationAnswers[key]
        if (answer instanceof Error) throw answer
        return answer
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
    useAppSectionsHidden: (hidden: boolean): void => {
      host.hidden.push(hidden)
    },
    AppSections: (props: {
      readonly sections: readonly {
        readonly id: string
        readonly render: () => React.ReactElement
      }[]
    }): null => {
      host.render = props.sections.find((s) => s.id === 'system')?.render ?? null
      return null
    },
    SegmentedTabs: (props: {
      readonly options: readonly {
        readonly id: string
        readonly label: string
      }[]
      readonly onChange: (id: string) => void
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'SegmentedTabs' },
        props.options.map((o) =>
          React.createElement(
            'button',
            {
              key: o.id,
              'data-press': o.label,
              onClick: () => props.onChange(o.id),
            },
            o.label,
          ),
        ),
      ),
    SettingsSchemaForm: (props: {
      readonly addonId: string
      readonly cap: string
      readonly scope?: string
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'SettingsSchemaForm' },
        `settings:${props.addonId}/${props.cap}/${props.scope ?? ''}`,
      ),
    FormSheet: FakeFormSheet,
    LogView: FakeLogView,
    SelectRow: FakeSelectRow,
    SearchField: FakeSearchField,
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

function loadPlugin(host: FakeHost): PluginModule {
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    'react-native': FAKE_RN,
    'expo-image': FAKE_EXPO_IMAGE,
    '@dominevo/viewer-kit': fakeKit(host),
  }
  const module: { exports: unknown } = { exports: {} }
  const load: unknown = new Function(
    'require',
    'module',
    'exports',
    readFileSync(join(out, 'index.native.js'), 'utf8'),
  )
  if (typeof load !== 'function') throw new Error('the bundle did not evaluate to a function')
  load((id: string): unknown => modules[id], module, module.exports)
  if (!isPluginModule(module.exports)) throw new Error('the bundle exports no default component')
  return module.exports
}

const ANSWERED: Answers = {
  'addons.list': RAW_ADDONS,
  'addons.listUpdates': RAW_ADDON_UPDATES,
  'nodes.clusterAddonStatus': RAW_PLACEMENT,
  'addonSettings.listSettingsIndex': RAW_SETTINGS_INDEX,
  'logs.query': RAW_LOG_PAGE,
  'userManagement.listUsers': RAW_USERS,
  'auth.listSessions': RAW_SESSIONS,
  'permissions.getCatalog': RAW_CATALOG,
  'permissions.getRoleOverrides': RAW_ROLE_OVERRIDES,
}

function newHost(overrides: Partial<FakeHost> = {}): FakeHost {
  return {
    answers: ANSWERED,
    reads: [],
    confirmAnswer: true,
    confirms: [],
    mutations: [],
    mutationAnswers: {},
    hidden: [],
    back: null,
    render: null,
    ...overrides,
  }
}

interface Mounted {
  readonly text: () => string
  readonly html: () => string
  readonly has: (label: string) => boolean
  readonly press: (label: string) => Promise<void>
  readonly type: (field: string, value: string) => Promise<void>
  readonly unmount: () => void
}

const mounted: Mounted[] = []
afterAll(() => mounted.forEach((m) => m.unmount()))

function open(host: FakeHost): Mounted {
  const plugin = loadPlugin(host)
  const container = document.createElement('div')
  let root: Root | null = null
  act(() => {
    root = createRoot(container)
    root.render(React.createElement(plugin.default))
  })
  const render = host.render
  if (render === null) throw new Error('the app mounted no system section')
  const System = (): React.ReactElement => render()
  act(() => root?.render(React.createElement(System)))
  const find = (label: string): HTMLButtonElement | null =>
    [...container.querySelectorAll('button')].find((b) => b.getAttribute('data-press') === label) ??
    null
  const settle = async (): Promise<void> => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  }
  const view: Mounted = {
    text: () => container.textContent ?? '',
    html: () => container.innerHTML,
    has: (label) => find(label) !== null,
    press: async (label) => {
      const button = find(label)
      if (button === null)
        throw new Error(`nothing to press named "${label}" in: ${container.textContent ?? ''}`)
      await act(async () => {
        button.click()
        await settle()
      })
    },
    type: async (field, value) => {
      const input = container.querySelector<HTMLInputElement>(`input[data-field="${field}"]`)
      if (input === null) throw new Error(`no field "${field}"`)
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      await act(async () => {
        setter?.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await settle()
      })
    },
    unmount: () => act(() => root?.unmount()),
  }
  mounted.push(view)
  return view
}

const lastRead = (host: FakeHost, key: string): unknown =>
  host.reads.filter((r) => r.key === key).at(-1)?.input

function manifestOf(row: unknown): object {
  if (typeof row !== 'object' || row === null || !('manifest' in row)) return {}
  return typeof row.manifest === 'object' && row.manifest !== null ? row.manifest : {}
}

describe('System › Addons', () => {
  it('draws skeletons while the hub has not answered, and no empty state', () => {
    const view = open(newHost({ answers: {} }))
    expect(view.text()).not.toContain('No addons installed')
    expect(view.text()).not.toContain('Pipeline')
  })
  it('an addon row draws the icon file its manifest declares, and the addon glyph without one', () => {
    const [pipeline, ...others] = RAW_ADDONS
    const withIcon = {
      manifest: { ...manifestOf(pipeline), icon: 'assets/icon.svg' },
      process: { pid: 4242, mode: 'forked', state: 'running' },
      health: { phase: 'healthy', lastError: null },
    }
    const html = open(
      newHost({ answers: { ...ANSWERED, 'addons.list': [withIcon, ...others] } }),
    ).html()
    const row = rowTag(html, 'Pipeline')
    expect(row).toContain('data-logo="hub:/api/addon-assets/pipeline/assets/icon.svg"')
    expect(row).toContain('data-auth="Bearer test"')
    const plain = rowTag(html, 'Auth')
    expect(plain).not.toContain('data-logo')
    expect(plain).toContain('data-glyph="puzzle"')
  })
  it('a hub that answered with no addon is an empty state', () => {
    expect(open(newHost({ answers: { ...ANSWERED, 'addons.list': [] } })).text()).toContain(
      'No addons installed',
    )
  })
  it('a failed read is an error with Retry, not an empty list', () => {
    const view = open(newHost({ answers: { ...ANSWERED, 'addons.list': new Error('boom') } }))
    expect(view.text()).toContain('The hub did not answer')
    expect(view.text()).toContain('action:Retry')
    expect(view.text()).not.toContain('No addons installed')
  })
  it('lists every addon with its version, status and the update its package has', () => {
    const host = newHost()
    const text = open(host).text()
    expect(text).toContain('Pipeline | @dominevo/addon-pipeline 2.0.0 | status:success')
    expect(text).toContain('badge:Update 2.1.0')
    expect(text).toContain('MQTT broker | @dominevo/addon-mqtt-broker 0.9.0 | status:danger')
    expect(text).toContain('badge:1.0.0 on hold')
    expect(host.reads.some((r) => r.key === 'userManagement.listUsers')).toBe(false)
  })
  it('the search narrows the list, and nothing matching offers to clear', async () => {
    const view = open(newHost())
    await view.type('Search addons', 'mqtt')
    expect(view.text()).toContain('MQTT broker')
    expect(view.text()).not.toContain('Pipeline')
    await view.type('Search addons', 'zzz')
    expect(view.text()).toContain('No addon matches')
  })
  it('an addon opens as a pushed screen with its runner, its nodes and its cluster settings', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Pipeline')
    expect(host.hidden.at(-1)).toBe(true)
    const text = view.text()
    expect(text).toContain('Version=2.0.0')
    expect(text).toContain('Process id=4242')
    expect(text).toContain('Garage | status:success | 1.9.0 | badge:Out of sync')
    expect(text).toContain('settings:pipeline/pipeline-settings/cluster')
    expect(text).not.toContain('pipeline-settings/node')
    await act(async () => {
      expect(host.back?.()).toBe(true)
    })
    expect(view.has('Addons')).toBe(true)
  })
  it('a confirmed update installs that package version and reads as a job', async () => {
    const host = newHost({
      mutationAnswers: { 'addons.updatePackage': { success: true } },
    })
    const view = open(host)
    await view.press('Pipeline')
    await view.press('Update to 2.1.0')
    expect(host.confirms).toEqual(['Update Pipeline to 2.1.0?'])
    expect(host.mutations).toEqual([
      {
        key: 'addons.updatePackage',
        input: { name: '@dominevo/addon-pipeline', version: '2.1.0' },
      },
    ])
    expect(view.text()).toContain('Pipeline → 2.1.0 | job:succeeded')
  })
  it('an update the hub refused is a failed job, never a success', async () => {
    const host = newHost({
      mutationAnswers: {
        'addons.updatePackage': { success: false, error: 'held' },
      },
    })
    const view = open(host)
    await view.press('Pipeline')
    await view.press('Update to 2.1.0')
    expect(view.text()).toContain('job:failed')
  })
  it('a declined confirmation sends nothing', async () => {
    const host = newHost({ confirmAnswer: false })
    const view = open(host)
    await view.press('Pipeline')
    await view.press('Update to 2.1.0')
    await view.press('Restart addon')
    expect(host.confirms).toEqual(['Update Pipeline to 2.1.0?', 'Restart Pipeline?'])
    expect(host.mutations).toEqual([])
  })
  it('restart is asked for the addon by id', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Pipeline')
    await view.press('Restart addon')
    expect(host.mutations).toEqual([{ key: 'addons.restartAddon', input: { addonId: 'pipeline' } }])
  })
  it('a held update is explained and cannot be started; the last error is shown', async () => {
    const view = open(newHost())
    await view.press('MQTT broker')
    expect(view.has('Update to 1.0.0')).toBe(false)
    expect(view.text()).toContain('needs a newer server')
    expect(view.text()).toContain('port 1883 in use')
    expect(view.text()).toContain('No other node carries this addon')
    expect(view.text()).not.toContain('Process id')
  })
  it('no addon, protected or not, is offered for removal', async () => {
    const view = open(newHost())
    await view.press('Auth')
    expect(view.text()).toContain('This addon has no cluster-wide settings')
    expect(view.text()).not.toMatch(/uninstall|remove|delete/i)
    expect(view.has('Restart addon')).toBe(true)
  })
})

describe('System › Logs', () => {
  it('asks the hub for the newest page and draws it oldest first, naming the source', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Logs')
    expect(lastRead(host, 'logs.query')).toEqual({ level: 'info', limit: 300 })
    const text = view.text()
    expect(text).toContain('Source: winston-logging. The newest 2 lines it returned.')
    expect(text.indexOf('first line')).toBeLessThan(text.indexOf('second line'))
    expect(text).not.toContain('20 seconds')
  })
  it('says so when the answer is the hub’s short memory', async () => {
    const page = { entries: [], done: true, source: 'ring' }
    const view = open(newHost({ answers: { ...ANSWERED, 'logs.query': page } }))
    await view.press('Logs')
    expect(view.text()).toContain('only holds about the last 20 seconds')
    expect(view.text()).toContain('No log lines')
  })
  it('level, addon and device narrow the read on the hub', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Logs')
    await view.press('level:warn')
    await view.press('pick:Pipeline')
    await view.type('Device id', '7')
    expect(lastRead(host, 'logs.query')).toEqual({
      level: 'warn',
      limit: 300,
      tags: { addonId: 'pipeline', deviceId: 7 },
    })
  })
  it('text that is not a device id asks nothing and says why', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Logs')
    const before = host.reads.filter((r) => r.key === 'logs.query').length
    await view.type('Device id', 'porch')
    expect(view.text()).toContain('That is not a device id')
    expect(view.text()).not.toContain('first line')
    expect(host.reads.filter((r) => r.key === 'logs.query')).toHaveLength(before)
  })
  it('a failed read is an error with Retry, and a pending one draws no line', async () => {
    const failed = open(newHost({ answers: { ...ANSWERED, 'logs.query': new Error('boom') } }))
    await failed.press('Logs')
    expect(failed.text()).toContain('action:Retry')
    const { 'logs.query': _omit, ...rest } = ANSWERED
    const pending = open(newHost({ answers: rest }))
    await pending.press('Logs')
    expect(pending.text()).not.toContain('No log lines')
    expect(pending.text()).not.toContain('Source:')
  })
})

describe('System › Access', () => {
  it('lists people with their role, and every session with its owner', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    const text = view.text()
    expect(text).toContain('Rita | root | badge:Administrator | badge:Break-glass')
    expect(text).toContain('vera | vera@example.test | badge:Viewer')
    expect(text).toContain('otto | otto | badge:Viewer | badge:Disabled')
    expect(text).toContain('Phone | vera · 10.0.0.7')
    expect(text).toContain('badge:This app')
    expect(host.reads.some((r) => r.key === 'logs.query')).toBe(false)
  })
  it('a session is ended by id behind a confirmation; the app’s own session cannot be', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    expect(view.text().match(/menu:Sign out/g)).toHaveLength(1)
    await view.press('Sign out')
    expect(host.confirms).toEqual(['Sign out Phone?'])
    expect(host.mutations).toEqual([{ key: 'auth.revokeSessions', input: { id: 's-old' } }])
  })
  it('a declined sign-out sends nothing', async () => {
    const host = newHost({ confirmAnswer: false })
    const view = open(host)
    await view.press('Access')
    await view.press('Sign out')
    expect(host.mutations).toEqual([])
  })
  it('a person opens as a pushed screen with their permissions as they stand', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('vera')
    expect(host.hidden.at(-1)).toBe(true)
    const text = view.text()
    expect(text).toContain('Role=Viewer')
    expect(text).toContain('Devices=1 device')
    expect(text).toContain(
      'Use network tools | net-tools.use | status:success | Allowed | badge:Set for this person',
    )
    expect(text).toContain('Scan the network | net-tools.scan | status:neutral | Not allowed')
  })
  it('a permission change stores the person’s whole access once, every other item kept', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('vera')
    await view.press('Scan the network')
    expect(host.confirms).toEqual(['Allow Scan the network for vera?'])
    expect(host.mutations).toEqual([
      {
        key: 'userManagement.setUserAccess',
        input: {
          userId: 'u-viewer',
          access: {
            kind: 'grants',
            items: [
              { kind: 'device', deviceId: 7 },
              { kind: 'feature', featureId: 'net-tools.use', effect: 'grant' },
              { kind: 'feature', featureId: 'net-tools.scan', effect: 'grant' },
            ],
          },
        },
      },
    ])
  })
  it('a role change is the admin flag, then the access, behind one confirmation', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('vera')
    await view.press('Make administrator')
    expect(host.confirms).toEqual(['Make vera an administrator?'])
    expect(host.mutations).toEqual([
      {
        key: 'userManagement.updateUser',
        input: { id: 'u-viewer', isAdmin: true },
      },
      {
        key: 'userManagement.setUserAccess',
        input: { userId: 'u-viewer', access: { kind: 'admin' } },
      },
    ])
  })
  it('a failed first write stops the role change', async () => {
    const host = newHost({
      mutationAnswers: { 'userManagement.updateUser': new Error('no') },
    })
    const view = open(host)
    await view.press('Access')
    await view.press('vera')
    await view.press('Make administrator')
    expect(host.mutations.map((m) => m.key)).toEqual(['userManagement.updateUser'])
  })
  it('access this app cannot read is never written: no role, no permission to press', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('otto')
    expect(view.text()).toContain('cannot become an administrator')
    expect(view.text()).toContain('its permissions are not changed here')
    expect(view.has('Make administrator')).toBe(false)
    expect(view.has('Scan the network')).toBe(false)
  })
  it('a new account needs a name and a long enough password before anything is sent', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('New account')
    await view.type('username', 'nina')
    await view.type('password', 'short')
    await view.press('Create')
    expect(view.text()).toContain('error:The password needs at least 8 characters.')
    expect(host.mutations).toEqual([])
  })
  it('creates a viewer account, and the password is never drawn', async () => {
    const host = newHost()
    const view = open(host)
    await view.press('Access')
    await view.press('New account')
    await view.type('username', ' nina ')
    await view.type('password', 'correct-horse')
    expect(view.text()).not.toContain('correct-horse')
    await view.press('Create')
    expect(host.mutations).toEqual([
      {
        key: 'userManagement.createUser',
        input: { username: 'nina', password: 'correct-horse', isAdmin: false },
      },
    ])
    expect(view.text()).not.toContain('correct-horse')
    expect(view.text()).not.toContain('Initial password')
  })
  it('a refused account keeps the sheet open with the hub’s reason', async () => {
    const host = newHost({
      mutationAnswers: {
        'userManagement.createUser': new Error('Username already exists'),
      },
    })
    const view = open(host)
    await view.press('Access')
    await view.press('New account')
    await view.type('username', 'vera')
    await view.type('password', 'correct-horse')
    await view.press('Create')
    expect(view.text()).toContain('error:Username already exists')
    expect(view.text()).not.toContain('correct-horse')
  })
})
