/**
 * The Devices section of the built Admin app against a fake host: what it draws for each hub answer,
 * what a press sends, and that nothing is sent before a confirmation.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FAKE_EXPO_IMAGE, rowTag, thumbAttrs } from './thumb-attrs.js'
import {
  RAW_BINDINGS,
  RAW_CAMERA,
  RAW_CAMERA_RECORD,
  RAW_DEVICE_BINDINGS,
  RAW_DEVICES,
  RAW_IDENTITY_LINKS,
  RAW_INTEGRATIONS,
  RAW_LINKED,
  RAW_LOG_PAGE,
  RAW_METRICS,
  RAW_NODE_DIRECTORY,
  RAW_POWER_LINKED,
  RAW_STATE,
  RAW_STREAM_STATS,
  RAW_SWITCHES,
} from './devices-fixtures.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = mkdtempSync(join(tmpdir(), 'admin-app-devices-'))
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
interface FakeSection {
  readonly id: string
  readonly render: () => React.ReactElement
}
interface Sent {
  readonly key: string
  readonly input: unknown
}
interface FakeHost {
  /** `cap.method` → the answer; an absent key stays pending, an `Error` is a failed read. */
  answers: Answers
  sections: readonly FakeSection[]
  hidden: boolean[]
  confirmAnswer: boolean
  confirms: { readonly title: string; readonly message?: string }[]
  mutations: Sent[]
  mutationError: Error | null
  /** What a mutation answers when it does not throw. */
  mutationAnswer: unknown
  notices: string[]
  queries: Sent[]
  back: (() => boolean) | null
  /** The open sheet. */
  sheet: FakeSheet | null
}
interface FakeSheet {
  readonly title: string
  readonly fields: readonly {
    readonly id: string
    readonly label: string
    readonly kind?: string
    readonly text?: string
  }[]
  readonly values: Readonly<Record<string, string>>
  readonly onChange: (id: string, value: string) => void
  readonly onSubmit: () => void
  readonly onCancel: () => void
}

type Props = Readonly<Record<string, unknown>> & {
  readonly children?: React.ReactNode
}
const TEXT_PROPS = ['title', 'subtitle', 'label', 'body', 'description'] as const

function labelsOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    if (typeof item === 'string') return [item]
    if (typeof item !== 'object' || item === null || !('label' in item)) return []
    return 'value' in item
      ? [`${String(item.label)}=${String(item.value)}`]
      : [`[${String(item.label)}]`]
  })
}

/** A kit component nobody special-cased: its words and its children, so the text can be read. */
function passthrough(name: string): React.FC<Props> {
  return function Fake(props) {
    const words = TEXT_PROPS.flatMap((key) => (typeof props[key] === 'string' ? [props[key]] : []))
    const action =
      typeof props.action === 'object' && props.action !== null && 'label' in props.action
        ? props.action
        : null
    const text = [
      ...words,
      ...labelsOf(props.values),
      ...labelsOf(props.badges),
      ...labelsOf(props.items),
    ].join(' | ')
    const dimmed = props.dimmed === true ? 'true' : undefined
    const onPress = props.onPress
    const body = [
      text,
      props.trailing as React.ReactNode,
      props.children,
      action !== null && 'onPress' in action && typeof action.onPress === 'function'
        ? React.createElement(
            'button',
            {
              key: 'action',
              'data-press': String(action.label),
              onClick: action.onPress,
            },
            String(action.label),
          )
        : null,
    ]
    if (typeof onPress === 'function' && props.disabled !== true) {
      return React.createElement(
        'button',
        {
          'data-kit': name,
          'data-press': words[0] ?? '',
          'data-dimmed': dimmed,
          ...thumbAttrs(props.thumbnail),
          onClick: () => void onPress(),
        },
        ...body,
      )
    }
    return React.createElement(
      'div',
      { 'data-kit': name, 'data-dimmed': dimmed, ...thumbAttrs(props.thumbnail) },
      ...body,
    )
  }
}

function fakeQuery(
  host: FakeHost,
  cap: string,
  method: string,
  input: unknown,
  opts: unknown,
): unknown {
  const refetch = async (): Promise<void> => undefined
  const key = `${cap}.${method}`
  const enabled =
    typeof opts !== 'object' || opts === null || !('enabled' in opts) || opts.enabled !== false
  if (enabled) host.queries.push({ key, input })
  if (!enabled || !(key in host.answers))
    return {
      status: 'pending',
      data: undefined,
      error: null,
      isFetching: enabled,
      refetch,
    }
  const answer = host.answers[key]
  if (answer instanceof Error)
    return {
      status: 'error',
      data: undefined,
      error: answer,
      isFetching: false,
      refetch,
    }
  return {
    status: 'success',
    data: answer,
    error: null,
    isFetching: false,
    refetch,
  }
}

function fakeKit(host: FakeHost): Readonly<Record<string, unknown>> {
  // One client for the life of the host, as the kit gives.
  const client = {
    mutate: async (cap: string, method: string, input: unknown): Promise<unknown> => {
      host.mutations.push({ key: `${cap}.${method}`, input })
      if (host.mutationError !== null) throw host.mutationError
      return host.mutationAnswer
    },
  }
  const fixed: Readonly<Record<string, unknown>> = {
    useCapClient: () => client,
    FormSheet: (props: FakeSheet & { readonly visible: boolean }) => {
      host.sheet = props.visible ? props : null
      // An unmounted sheet is a closed sheet.
      React.useEffect(
        () => () => {
          host.sheet = null
        },
        [],
      )
      return null
    },
    useKitIsAdmin: () => true,
    KitScreenScroll: passthrough('ScrollView'),
    useHubUrl: () => (path: string) => `hub:${path}`,
    useAuthHeaders: () => (): Record<string, string> => ({ Authorization: 'Bearer test' }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useKitTheme: () => ({
      colors: { warning: 'warning', foregroundMuted: 'muted' },
    }),
    useCapQuery: (cap: string, method: string, input: unknown, opts: unknown) =>
      fakeQuery(host, cap, method, input, opts),
    useCapMutation: (cap: string, method: string) => ({
      isPending: false,
      mutateAsync: async (input: unknown): Promise<unknown> => {
        host.mutations.push({ key: `${cap}.${method}`, input })
        if (host.mutationError !== null) throw host.mutationError
        return host.mutationAnswer
      },
    }),
    useConfirm:
      () =>
      async (options: { readonly title: string; readonly message?: string }): Promise<boolean> => {
        host.confirms.push({ title: options.title, message: options.message })
        return host.confirmAnswer
      },
    useNotice:
      () =>
      (options: { readonly title: string }): void => {
        host.notices.push(options.title)
      },
    useHostBack: (handler: () => boolean): void => {
      host.back = handler
    },
    useAppSectionsHidden: (hidden: boolean): void => {
      host.hidden.push(hidden)
    },
    matchesQuery: (text: string, query: string): boolean =>
      text.toLowerCase().includes(query.toLowerCase()),
    AppSections: (props: { readonly sections: readonly FakeSection[] }): null => {
      host.sections = props.sections
      return null
    },
    ScreenToolbar: (props: {
      readonly title?: string
      readonly subtitle?: string
      readonly logo?: React.ReactNode
      readonly actions?: readonly {
        readonly id: string
        readonly label: string
        readonly onPress: () => void
      }[]
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'ScreenToolbar' },
        `${props.title ?? ''} ${props.subtitle ?? ''}`,
        props.logo,
        (props.actions ?? []).map((action) =>
          React.createElement(
            'button',
            { key: action.id, 'data-press': action.label, onClick: action.onPress },
            `{${action.label}}`,
          ),
        ),
      ),
    SegmentedTabs: (props: {
      readonly options: readonly { readonly id: string; readonly label: string }[]
      readonly value: string
      readonly onChange: (id: string) => void
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'SegmentedTabs' },
        props.options.map((o) =>
          React.createElement(
            'button',
            { key: o.id, 'data-press': `tab:${o.label}`, onClick: () => props.onChange(o.id) },
            `(${o.label}${o.id === props.value ? '*' : ''})`,
          ),
        ),
      ),
    StatusPill: (props: { readonly status: string; readonly label?: string }) =>
      React.createElement(
        'span',
        { 'data-kit': 'StatusPill' },
        ` <${props.status}:${props.label ?? ''}> `,
      ),
    SearchField: (props: { readonly value: string; readonly onChange: (v: string) => void }) =>
      React.createElement('input', {
        'data-kit': 'SearchField',
        value: props.value,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value),
      }),
    FilterChips: (props: {
      readonly options: readonly {
        readonly id: string
        readonly label: string
      }[]
      readonly selected: readonly string[]
      readonly onChange: (selected: readonly string[]) => void
    }) =>
      React.createElement(
        'div',
        { 'data-kit': 'FilterChips' },
        props.options.map((o) =>
          React.createElement(
            'button',
            {
              key: o.id,
              'data-press': `chip:${o.label}`,
              onClick: () =>
                props.onChange(
                  props.selected.includes(o.id)
                    ? props.selected.filter((id) => id !== o.id)
                    : [...props.selected, o.id],
                ),
            },
            `(${o.label})`,
          ),
        ),
      ),
    ToggleRow: (props: {
      readonly label: string
      readonly description?: string
      readonly value: boolean
      readonly disabled?: boolean
      readonly onValueChange: (value: boolean) => void
    }) =>
      React.createElement(
        'button',
        {
          'data-kit': 'ToggleRow',
          'data-press': `toggle:${props.label}`,
          disabled: props.disabled === true,
          onClick: () => props.onValueChange(!props.value),
        },
        `${props.label}=${props.value ? 'on' : 'off'} ${props.description ?? ''}`,
      ),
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

interface Mounted {
  readonly host: FakeHost
  readonly text: () => string
  readonly html: () => string
  readonly has: (label: string) => boolean
  readonly press: (label: string) => Promise<void>
  readonly type: (value: string) => Promise<void>
  readonly dimmed: () => readonly string[]
  readonly inSheet: (run: (sheet: FakeSheet) => void) => Promise<void>
}

const roots: Root[] = []
afterAll(() => act(() => roots.forEach((root) => root.unmount())))

function open(answers: Answers, overrides: Partial<FakeHost> = {}): Mounted {
  const host: FakeHost = {
    answers,
    sections: [],
    hidden: [],
    confirmAnswer: true,
    confirms: [],
    mutations: [],
    mutationError: null,
    mutationAnswer: { success: true },
    notices: [],
    queries: [],
    back: null,
    sheet: null,
    ...overrides,
  }
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    'react-native': FAKE_RN,
    'expo-image': FAKE_EXPO_IMAGE,
    '@dominevo/viewer-kit': fakeKit(host),
  }
  const module: { exports: { default?: React.ComponentType } } = {
    exports: {},
  }
  const load: unknown = new Function(
    'require',
    'module',
    'exports',
    readFileSync(join(out, 'index.native.js'), 'utf8'),
  )
  if (typeof load !== 'function') throw new Error('the bundle did not evaluate to a function')
  load(
    (id: string): unknown => {
      if (!(id in modules)) throw new Error(`the bundle required ${id}`)
      return modules[id]
    },
    module,
    module.exports,
  )
  const App = module.exports.default
  if (App === undefined) throw new Error('the bundle exports no default component')
  const shell = document.createElement('div')
  const container = document.createElement('div')
  act(() => {
    const shellRoot = createRoot(shell)
    roots.push(shellRoot)
    shellRoot.render(React.createElement(App))
  })
  const section = host.sections.find((s) => s.id === 'devices')
  if (section === undefined) throw new Error('no devices section')
  const Devices = (): React.ReactElement => section.render()
  act(() => {
    const root = createRoot(container)
    roots.push(root)
    root.render(React.createElement(Devices))
  })
  const find = (label: string): HTMLButtonElement | null =>
    [...container.querySelectorAll('button')].find((b) => b.getAttribute('data-press') === label) ??
    null
  return {
    host,
    text: () => container.textContent ?? '',
    html: () => container.innerHTML,
    has: (label) => find(label) !== null,
    press: async (label) => {
      const button = find(label)
      if (button === null)
        throw new Error(`nothing to press named "${label}" in: ${container.textContent ?? ''}`)
      await act(async () => {
        button.click()
        await Promise.resolve()
        await Promise.resolve()
      })
    },
    type: async (value) => {
      const input = container.querySelector('input')
      if (input === null) throw new Error('no search field')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      await act(async () => {
        setter?.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    dimmed: () =>
      [...container.querySelectorAll('[data-dimmed="true"]')].map(
        (el) => el.getAttribute('data-press') ?? '',
      ),
    inSheet: async (run) => {
      const sheet = host.sheet
      if (sheet === null) throw new Error('no sheet is open')
      await act(async () => {
        run(sheet)
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
    },
  }
}

const ANSWERED: Answers = {
  'deviceManager.listAll': RAW_DEVICES,
  'deviceManager.getAllBindings': RAW_BINDINGS,
  'nodes.directory': RAW_NODE_DIRECTORY,
  'deviceManager.getLinkedDevices': { mode: 'manual', devices: [] },
  'pipelineOrchestrator.getCameraSwitches': RAW_SWITCHES,
}

describe('the device list', () => {
  it('is a skeleton until the hub answers, and asks for the slim list', () => {
    const app = open({})
    expect(app.text()).not.toContain('No devices')
    expect(app.has('Front door')).toBe(false)
    expect(app.host.queries).toContainEqual({
      key: 'deviceManager.listAll',
      input: { projection: 'slim' },
    })
  })
  it('a failed read is an error with Retry, never an empty list', () => {
    const app = open({ 'deviceManager.listAll': new Error('hub unreachable') })
    expect(app.text()).toContain('The hub did not answer')
    expect(app.text()).toContain('hub unreachable')
    expect(app.has('Retry')).toBe(true)
    expect(app.text()).not.toContain('No devices')
  })
  it('a row carries its provider logo when the addon declares one, and its kind glyph otherwise', () => {
    const addons = [{ manifest: { id: 'provider-rtsp', icon: 'assets/icon.svg' } }]
    const html = open({ ...ANSWERED, 'addons.list': addons }).html()
    const door = rowTag(html, 'Front door')
    expect(door).toContain('data-logo="hub:/api/addon-assets/provider-rtsp/assets/icon.svg"')
    expect(door).toContain('data-auth="Bearer test"')
    expect(door).toContain('data-glyph="camera"')
    const boiler = rowTag(html, 'Boiler room')
    expect(boiler).not.toContain('data-logo')
    expect(boiler).toContain('data-glyph="box"')
  })
  it('the device page carries the provider logo in its toolbar; none when the addon declares none', async () => {
    const addons = [{ manifest: { id: 'provider-rtsp', icon: 'assets/icon.svg' } }]
    const app = open({ ...ANSWERED, 'addons.list': addons })
    expect(app.html()).not.toContain('data-toolbar-logo')
    await app.press('Front door')
    expect(app.html()).toContain(
      'data-toolbar-logo="hub:/api/addon-assets/provider-rtsp/assets/icon.svg"',
    )
    expect(app.html()).toContain('data-toolbar-auth="Bearer test"')
    const plain = open(ANSWERED)
    await plain.press('Front door')
    expect(plain.html()).not.toContain('data-toolbar-logo')
  })
  it('a hub with no device is an empty state', () => {
    expect(open({ ...ANSWERED, 'deviceManager.listAll': [] }).text()).toContain('No devices')
  })
  it('lists the devices without a parent: name, kind, status and node; a parent counts its children', () => {
    const app = open(ANSWERED)
    const text = app.text()
    expect(text).toContain('Front door | Porch | Camera | Garage, Hub')
    expect(text).toContain('<online:Online>')
    expect(text).toContain('Boiler room | Container | [2 children]')
    expect(app.has('Boiler temperature')).toBe(false)
    expect(text).toContain('4 devices')
  })
  it('draws the list before the bindings answer, without a node and without a node filter', () => {
    const app = open({ 'deviceManager.listAll': RAW_DEVICES })
    expect(app.text()).toContain('Front door | Porch | Camera')
    expect(app.text()).not.toContain('Garage')
    expect(app.has('chip:Hub')).toBe(false)
    expect(app.has('chip:Camera')).toBe(true)
  })
  it('bindings that failed are a retry row; the devices still draw', () => {
    const app = open({
      ...ANSWERED,
      'deviceManager.getAllBindings': new Error('slow'),
    })
    expect(app.text()).toContain('Nodes could not be read')
    expect(app.has('Front door')).toBe(true)
  })
  it('a search looks through the children too, and a child names its parent', async () => {
    const app = open(ANSWERED)
    await app.type('boiler t')
    expect(app.has('Boiler temperature')).toBe(true)
    expect(app.has('Front door')).toBe(false)
    expect(app.text()).toContain('[In Boiler room]')
    expect(app.text()).toContain('<offline:Offline>')
    expect(app.text()).toContain('1 of 4 devices matches')
  })
  it('a status filter keeps that status; a disabled device reads Disabled and is dimmed', async () => {
    const app = open(ANSWERED)
    await app.press('chip:Disabled')
    expect(app.has('Annex pump')).toBe(true)
    expect(app.has('Front door')).toBe(false)
    expect(app.text()).toContain('<offline:Disabled>')
    expect(app.dimmed()).toEqual(['Annex pump'])
  })
  it('a node filter keeps the devices that node serves', async () => {
    const app = open(ANSWERED)
    await app.press('chip:Garage')
    expect(app.has('Front door')).toBe(true)
    expect(app.has('Boiler temperature')).toBe(false)
  })
  it('filters that leave nothing offer to clear them', async () => {
    const app = open(ANSWERED)
    await app.type('zzz')
    expect(app.text()).toContain('No device matches')
    await app.press('Clear search and filters')
    expect(app.has('Front door')).toBe(true)
  })
  it('a filter group with one option is not drawn', () => {
    const app = open({ ...ANSWERED, 'deviceManager.listAll': [RAW_CAMERA] })
    expect(app.has('chip:Camera')).toBe(false)
    expect(app.has('chip:Online')).toBe(false)
  })
})

describe('a device', () => {
  it('opens as a pushed screen with its identity; Back returns to the list', async () => {
    const app = open(ANSWERED)
    expect(app.host.hidden).toEqual([])
    await app.press('Front door')
    expect(app.host.hidden.at(-1)).toBe(true)
    const text = app.text()
    expect(text).toContain('Provider=provider-rtsp')
    expect(text).toContain('Node=Garage, Hub')
    expect(text).toContain('Device id=101')
    expect(text).toContain('Stable id=cam-front')
    expect(text).toContain('Integration=rtsp-1')
    await act(async () => {
      expect(app.host.back?.()).toBe(true)
    })
    expect(app.has('Boiler room')).toBe(true)
  })
  it('a parent lists its children, a child links its parent, and Back walks the same way home', async () => {
    const app = open(ANSWERED)
    await app.press('Boiler room')
    expect(app.text()).toContain('Children')
    await app.press('Boiler temperature')
    expect(app.text()).toContain('Part of')
    expect(app.text()).toContain('Stable id=box-temp')
    await act(async () => {
      app.host.back?.()
    })
    expect(app.text()).toContain('Stable id=box')
    await act(async () => {
      app.host.back?.()
    })
    expect(app.has('Front door')).toBe(true)
  })
  it('shows no node line while the bindings are unknown', async () => {
    const app = open({
      ...ANSWERED,
      'deviceManager.getAllBindings': undefined,
    })
    await app.press('Front door')
    expect(app.text()).not.toContain('Node=')
  })
  it('lists the devices linked to it', async () => {
    const app = open({
      ...ANSWERED,
      'deviceManager.getLinkedDevices': RAW_LINKED,
    })
    await app.press('Front door')
    expect(app.text()).toContain('Linked devices')
    await app.press('Boiler temperature')
    expect(app.text()).toContain('Stable id=box-temp')
  })
  it('asks the camera switches only of a camera', async () => {
    const app = open(ANSWERED)
    await app.press('Boiler room')
    expect(app.host.queries.some((q) => q.key === 'pipelineOrchestrator.getCameraSwitches')).toBe(
      false,
    )
    expect(app.text()).not.toContain('Camera functions')
  })
})

describe('device actions', () => {
  it('a declined confirmation sends nothing', async () => {
    const app = open(ANSWERED, { confirmAnswer: false })
    await app.press('Front door')
    await app.press('Disable device')
    await app.press('Remove device')
    await app.press('toggle:Recording')
    expect(app.host.confirms.map((c) => c.title)).toEqual([
      'Disable Front door?',
      'Remove Front door?',
      'Turn off Recording for Front door?',
    ])
    expect(app.host.mutations).toEqual([])
  })
  it('disable goes to the device manager for that device; a disabled device offers Enable', async () => {
    const app = open(ANSWERED)
    await app.press('Front door')
    expect(app.has('Enable device')).toBe(false)
    await app.press('Disable device')
    expect(app.host.mutations).toEqual([{ key: 'deviceManager.disable', input: { deviceId: 101 } }])

    const off = open(ANSWERED)
    await off.press('chip:Disabled')
    await off.press('Annex pump')
    expect(off.has('Disable device')).toBe(false)
    await off.press('Enable device')
    expect(off.host.mutations).toEqual([{ key: 'deviceManager.enable', input: { deviceId: 202 } }])
  })
  it('a confirmed removal is sent once and returns to the list', async () => {
    const app = open(ANSWERED)
    await app.press('Front door')
    await app.press('Remove device')
    expect(app.host.mutations).toEqual([{ key: 'deviceManager.remove', input: { deviceId: 101 } }])
    expect(app.has('Boiler room')).toBe(true)
    expect(app.has('Remove device')).toBe(false)
  })
  it('a refused removal stays on the device', async () => {
    const app = open(ANSWERED, { mutationError: new Error('in use') })
    await app.press('Front door')
    await app.press('Remove device')
    expect(app.has('Remove device')).toBe(true)
  })
  it('a camera switch shows the hub label and state, and is written with the hub id after its cost was shown', async () => {
    const app = open(ANSWERED)
    await app.press('Front door')
    expect(app.text()).toContain('Recording=on')
    expect(app.text()).toContain('Object detection=off No addon provides this function')
    await app.press('toggle:Recording')
    expect(app.host.confirms).toEqual([
      {
        title: 'Turn off Recording for Front door?',
        message: 'Nothing is recorded from this camera.',
      },
    ])
    expect(app.host.mutations).toEqual([
      {
        key: 'pipelineOrchestrator.setCameraSwitch',
        input: { deviceId: 101, switchId: 'recording', enabled: false },
      },
    ])
  })
  it('a switch the hub calls unavailable cannot be pressed', async () => {
    const app = open(ANSWERED)
    await app.press('Front door')
    await app.press('toggle:Object detection')
    expect(app.host.confirms).toEqual([])
  })
})

const DETAILED: Answers = {
  ...ANSWERED,
  'deviceManager.getDevice': RAW_CAMERA_RECORD,
  'deviceManager.getBindings': RAW_DEVICE_BINDINGS,
  'deviceManager.listIdentityLinks': RAW_IDENTITY_LINKS,
  'integrations.list': RAW_INTEGRATIONS,
  'powerSource.getStatus': RAW_POWER_LINKED,
  'deviceState.getSnapshot': RAW_STATE,
  'userManagement.listUsers': [{ id: 'u1', username: 'ann', displayName: 'Ann' }],
  'notificationRules.listDeviceMutes': { mutedDeviceIds: [101] },
  'pipelineOrchestrator.getPipelineAssignment': { agentNodeId: 'agent-1' },
  'pipelineRunner.getCameraMetrics': RAW_METRICS,
  'audioMetrics.getCurrentSnapshot': { level: { dbfs: -30 } },
  'networkQuality.getDeviceStats': RAW_STREAM_STATS,
  'deviceAdminLink.getAdminLink': {
    url: 'http://10.0.0.7',
    label: 'Open camera page',
    target: 'device',
    host: '10.0.0.7',
  },
  'logs.query': RAW_LOG_PAGE,
}

function inputsOf(app: Mounted, key: string): readonly unknown[] {
  return app.host.queries.filter((q) => q.key === key).map((q) => q.input)
}

describe('the device header and its menu', () => {
  it('names the integration, the owner, the battery and the network link once each is known', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    const text = app.text()
    expect(text).toContain('Front RTSP')
    expect(text).toContain('[Owner: Ann]')
    expect(text).toContain('[Battery 42%, charging]')
    expect(text).toContain('[Home 72%]')
  })
  it('claims none of them while their reads have not answered', async () => {
    const app = open(ANSWERED)
    await app.press('Front door')
    const text = app.text()
    expect(text).not.toContain('Owner:')
    expect(text).not.toContain('Battery')
    expect(app.has('Reboot device')).toBe(false)
    expect(app.has('Power off')).toBe(false)
    expect(app.has('Restart provider-rtsp')).toBe(true)
  })
  it('a rebootable device with a linked switch offers reboot and the power actions; restart names the integration', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    await app.press('Reboot device')
    await app.press('Power on')
    await app.press('Power off')
    await app.press('Force restart')
    await app.press('Restart Front RTSP')
    expect(app.host.confirms.map((c) => c.title)).toEqual([
      'Reboot Front door?',
      'Power off Front door?',
      'Force restart Front door?',
      'Restart Front RTSP?',
    ])
    expect(app.host.mutations).toEqual([
      { key: 'reboot.reboot', input: { deviceId: 101 } },
      { key: 'powerSource.powerOn', input: { deviceId: 101 } },
      { key: 'powerSource.powerOff', input: { deviceId: 101 } },
      { key: 'powerSource.forceRestart', input: { deviceId: 101 } },
      { key: 'addons.restartAddon', input: { addonId: 'provider-rtsp' } },
    ])
  })
  it('a power command the hub refuses is said, not swallowed', async () => {
    const app = open(DETAILED, {
      mutationAnswer: { accepted: false, reason: 'switch-offline', message: 'Switch offline' },
    })
    await app.press('Front door')
    await app.press('Power on')
    expect(app.host.notices).toEqual(['Front door could not be powered on'])
  })
})

describe('the device overview', () => {
  it("a camera's live figures are asked of its pipeline node; a plain device asks none", async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    expect(inputsOf(app, 'pipelineRunner.getCameraMetrics')[0]).toEqual({
      deviceId: 101,
      nodeId: 'agent-1',
    })
    const text = app.text()
    expect(text).toContain('Frame rate')
    expect(text).toContain('Dropped frames')
    expect(text).toContain('Stream network: main')
    expect(text).toContain('This stream is losing packets.')

    const box = open(DETAILED)
    await box.press('Boiler room')
    for (const key of [
      'pipelineOrchestrator.getPipelineAssignment',
      'pipelineRunner.getCameraMetrics',
      'audioMetrics.getCurrentSnapshot',
      'networkQuality.getDeviceStats',
    ])
      expect(inputsOf(box, key)).toEqual([])
  })
  it('the metrics wait for the assignment instead of guessing a node', async () => {
    // No answer at all: the assignment read stays pending.
    const { 'pipelineOrchestrator.getPipelineAssignment': _pending, ...unassigned } = DETAILED
    const app = open(unassigned)
    await app.press('Front door')
    expect(inputsOf(app, 'pipelineRunner.getCameraMetrics')).toEqual([])
  })
  it('a muted device says so and its switch writes the opposite of what is shown', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    expect(app.text()).toContain('Notifications muted=off')
    await app.press('toggle:Notifications muted')
    expect(app.host.mutations).toEqual([
      { key: 'notificationRules.setDeviceMuted', input: { deviceId: 101, muted: false } },
    ])
  })
  it('a mute list that did not answer offers no switch', async () => {
    const app = open({ ...DETAILED, 'notificationRules.listDeviceMutes': new Error('down') })
    await app.press('Front door')
    expect(app.text()).toContain('State unknown')
    await app.press('toggle:Notifications')
    expect(app.host.mutations).toEqual([])
  })
  it('device info shows the hardware, the capabilities, the providers and the identity links', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    const text = app.text()
    expect(text).toContain('Manufacturer=Acme')
    expect(text).toContain('IP address (derived)=10.0.0.7')
    expect(text).toContain('Capabilities=Rebootable, Battery, resyncable')
    expect(text).toContain('object-detection')
    expect(text).toContain('[Added by another addon]')
    expect(text).toContain('Powered by · provider-unifi')
    expect(text).toContain('[Proposed]')
    expect(text).not.toContain('provider-onvif · x')
    await app.press('Boiler temperature')
    expect(app.text()).toContain('Stable id=box-temp')
  })
  it('resync is offered to a resyncable device only and is sent for that device', async () => {
    const app = open(DETAILED, { mutationAnswer: { changed: true, rebuiltChildren: 1 } })
    await app.press('Front door')
    await app.press('Resync with the source')
    expect(app.host.mutations).toEqual([
      { key: 'deviceManager.adoptionResync', input: { camDeviceId: 101 } },
    ])
    expect(app.host.notices).toEqual(['Re-aligned with the source: 1 child rebuilt.'])

    const plain = open(ANSWERED)
    await plain.press('Front door')
    expect(plain.has('Resync with the source')).toBe(false)
  })
  it('the web interface is linked only for a device that binds one and is online', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    expect(app.has('Open camera page')).toBe(true)

    const unbound = open({ ...DETAILED, 'deviceManager.getBindings': { entries: [] } })
    await unbound.press('Front door')
    expect(inputsOf(unbound, 'deviceAdminLink.getAdminLink')).toEqual([])
    expect(unbound.has('Open camera page')).toBe(false)

    const offline = open({
      ...DETAILED,
      'deviceManager.listAll': [{ ...RAW_CAMERA, online: false }],
    })
    await offline.press('Front door')
    expect(offline.has('Open camera page')).toBe(false)
  })
})

describe('the device tabs', () => {
  it("Logs asks the device's own lines, a container's by the container tag", async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    expect(inputsOf(app, 'logs.query')).toEqual([])
    await app.press('tab:Logs')
    expect(inputsOf(app, 'logs.query')[0]).toEqual({
      level: 'info',
      limit: 50,
      tags: { deviceId: 101 },
    })

    const box = open(DETAILED)
    await box.press('Boiler room')
    await box.press('tab:Logs')
    expect(inputsOf(box, 'logs.query')[0]).toEqual({
      level: 'info',
      limit: 50,
      tags: { containerDeviceId: 200 },
    })
  })
  it('State shows the snapshot, one card per capability', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    await app.press('tab:State')
    const text = app.text()
    expect(text).toContain('battery')
    expect(text).toContain('charging=solar')
    expect(text).toContain('detected=true')
    expect(text).not.toContain('Camera functions')
  })
  it('Events and Overview are tabs of every device', async () => {
    const app = open(ANSWERED)
    await app.press('Boiler room')
    expect(app.has('tab:Overview')).toBe(true)
    await app.press('tab:Events')
    expect(app.text()).not.toContain('Identity')
  })
})

const MOTION_WRITER = { writerCapName: 'motion-settings', writerAddonId: 'provider-cam' }
const RAW_AGGREGATE = {
  settings: {
    sections: [
      {
        id: 'motion',
        title: 'Motion',
        fields: [
          {
            type: 'boolean',
            key: 'motion',
            label: 'Motion alerts',
            value: true,
            immediate: true,
            ...MOTION_WRITER,
          },
          {
            type: 'number',
            key: 'sensitivity',
            label: 'Sensitivity',
            value: 5,
            min: 1,
            max: 10,
            showWhen: { field: 'online', equals: true },
            ...MOTION_WRITER,
          },
          { type: 'text', key: 'model', label: 'Model', value: 'X1', readonlyField: true },
        ],
      },
      {
        id: 'zones',
        title: 'Zones',
        fields: [{ type: 'tags', key: 'zones', label: 'Zones', value: [], ...MOTION_WRITER }],
      },
      {
        id: 'elsewhere',
        title: 'Elsewhere',
        location: 'top-tab',
        fields: [{ type: 'text', key: 'other', label: 'Other', ...MOTION_WRITER }],
      },
    ],
  },
  live: {
    sections: [
      {
        id: 'state',
        title: 'State',
        fields: [{ type: 'boolean', key: 'online', label: 'Online', value: true }],
      },
    ],
  },
}
const CONFIGURED: Answers = { ...DETAILED, 'deviceManager.getDeviceAggregate': RAW_AGGREGATE }
const BATCH = 'deviceManager.updateDeviceFieldsBatch'

describe('the Config tab of a device', () => {
  const config = async (answers: Answers, overrides: Partial<FakeHost> = {}): Promise<Mounted> => {
    const app = open(answers, overrides)
    await app.press('Front door')
    await app.press('tab:Config')
    return app
  }

  it('asks the merged settings of that device, and keeps the tab while they have not answered', async () => {
    const app = open(DETAILED)
    await app.press('Front door')
    expect(app.has('tab:Config')).toBe(true)
    expect(inputsOf(app, 'deviceManager.getDeviceAggregate')[0]).toEqual({ deviceId: 101 })
  })

  it('a device with nothing Config hosts has no Config tab', async () => {
    const nothing = open({
      ...DETAILED,
      'deviceManager.getDeviceAggregate': { settings: null, live: RAW_AGGREGATE.live },
    })
    await nothing.press('Front door')
    expect(nothing.has('tab:Config')).toBe(false)
    const elsewhere = open({
      ...DETAILED,
      'deviceManager.getDeviceAggregate': {
        settings: { sections: RAW_AGGREGATE.settings.sections.slice(2) },
        live: null,
      },
    })
    await elsewhere.press('Front door')
    expect(elsewhere.has('tab:Config')).toBe(false)
    expect(elsewhere.has('tab:Overview')).toBe(true)
  })

  it('is a row per section a sheet can draw, and names the settings it leaves out', async () => {
    const app = await config(CONFIGURED)
    expect(app.has('Motion')).toBe(true)
    expect(app.has('Zones')).toBe(false)
    expect(app.has('Elsewhere')).toBe(false)
    expect(app.text()).toContain('1 setting of this device is not in this app: Zones.')
  })

  it('a section opens as a sheet: its fields only, a read-only one as text, a condition read from what the device reports', async () => {
    const app = await config(CONFIGURED)
    await app.press('Motion')
    expect(app.host.sheet?.title).toBe('Motion')
    expect(app.host.sheet?.fields.map((f) => [f.id, f.kind])).toEqual([
      ['motion', 'boolean'],
      ['sensitivity', 'number'],
      ['model', 'note'],
    ])
    expect(app.host.sheet?.fields[2]?.text).toBe('Model: X1')
    expect(app.host.sheet?.values).toEqual({ motion: 'true', sensitivity: '5' })
  })

  it('nothing is written before Save, not even a setting the web saves at once; Save is one batched call', async () => {
    const app = await config(CONFIGURED)
    await app.press('Motion')
    await app.inSheet((sheet) => sheet.onChange('motion', 'false'))
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '7'))
    expect(app.host.mutations).toEqual([])
    await app.inSheet((sheet) => sheet.onSubmit())
    expect(app.host.mutations).toEqual([
      {
        key: BATCH,
        input: {
          deviceId: 101,
          changes: [
            { ...MOTION_WRITER, key: 'motion', value: false },
            { ...MOTION_WRITER, key: 'sensitivity', value: 7 },
          ],
        },
      },
    ])
    expect(app.host.sheet).toBeNull()
    expect(app.host.notices).toEqual([])
  })

  it('Cancel writes nothing, and a Save with nothing changed writes nothing', async () => {
    const app = await config(CONFIGURED)
    await app.press('Motion')
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '7'))
    await app.inSheet((sheet) => sheet.onCancel())
    expect(app.host.sheet).toBeNull()
    await app.press('Motion')
    expect(app.host.sheet?.values.sensitivity).toBe('5')
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '7'))
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '5'))
    await app.inSheet((sheet) => sheet.onSubmit())
    expect(app.host.mutations).toEqual([])
  })

  it('a value outside the bounds of the form is not sent', async () => {
    const app = await config(CONFIGURED)
    await app.press('Motion')
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '70'))
    await app.inSheet((sheet) => sheet.onSubmit())
    expect(app.host.mutations).toEqual([])
    expect(app.host.sheet?.values.sensitivity).toBe('70')
  })

  it('a provider that refuses its part is said, and the sheet stays with what was typed', async () => {
    const app = await config(CONFIGURED, {
      mutationAnswer: {
        success: false,
        failures: [{ ...MOTION_WRITER, error: 'The camera refused the change' }],
      },
    })
    await app.press('Motion')
    await app.inSheet((sheet) => sheet.onChange('sensitivity', '7'))
    await app.inSheet((sheet) => sheet.onSubmit())
    expect(app.host.notices).toEqual(['Front door was not saved'])
    expect(app.host.sheet?.values.sensitivity).toBe('7')
  })

  it('a call the hub refuses outright is said too', async () => {
    const app = await config(CONFIGURED, { mutationError: new Error('offline') })
    await app.press('Motion')
    await app.inSheet((sheet) => sheet.onChange('motion', 'false'))
    await app.inSheet((sheet) => sheet.onSubmit())
    expect(app.host.notices).toEqual(['Front door was not saved'])
    expect(app.host.sheet).not.toBeNull()
  })

  it('a device whose settings are all for another app says so instead of an empty tab', async () => {
    const app = await config({
      ...DETAILED,
      'deviceManager.getDeviceAggregate': {
        settings: {
          sections: [
            { id: 'info', title: 'Info', fields: [{ type: 'button', key: 'b', label: 'Press' }] },
          ],
        },
        live: null,
      },
    })
    expect(app.text()).toContain('No settings here')
  })
})
