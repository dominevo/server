// @vitest-environment jsdom
/**
 * "Opens on" (planning#1715) through the real editors and the real save; only the hub and the kit are
 * faked. A hub that predates the field strips it and answers success: the person is told, the editor
 * stays open, and a rule that was just created is edited from then on, never created twice.
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Fields = Readonly<Record<string, unknown>>
interface Option {
  readonly value: string
  readonly label: string
  readonly detail?: string
  readonly disabled?: boolean
}
interface SelectProps {
  readonly label: string
  readonly options: readonly Option[]
  readonly value: string
  readonly onChange: (next: string) => void
}
interface TextProps {
  readonly title?: string
  readonly children?: React.ReactNode
}

const hub = vi.hoisted(() => ({
  rules: [] as Readonly<Record<string, unknown>>[],
  timelapses: [] as Readonly<Record<string, unknown>>[],
  /** A hub that predates the field. */
  old: false,
  sent: [] as Readonly<Record<string, unknown>>[],
}))
const selects = vi.hoisted(() => new Map<string, unknown>())

function record(value: unknown): Fields {
  return value !== null && typeof value === 'object' ? { ...value } : {}
}

const STAMP = { createdBy: 'me', createdAt: 1, updatedAt: 2, readOnly: false }
const WINDOW = { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] }
const RULE: Fields = {
  ...STAMP,
  id: 'r1',
  name: 'Front door',
  delivery: 'immediate',
  targets: [{ targetId: 'phone' }],
}
const TIMELAPSE: Fields = {
  ...STAMP,
  id: 't1',
  name: 'Yard',
  deviceIds: [101],
  schedule: WINDOW,
  targets: [{ targetId: 'phone' }],
}

function saved(base: Fields, input: Fields): { readonly rule: Fields } {
  const merged = { ...base, ...record(input['patch'] ?? input['rule']) }
  const cleared: readonly unknown[] = Array.isArray(input['clear']) ? input['clear'] : []
  const gone = [...cleared, ...(hub.old ? ['opensOn'] : [])]
  return {
    rule: Object.fromEntries(Object.entries(merged).filter(([key]) => !gone.includes(key))),
  }
}

function action(raw: Fields): unknown {
  const input = record(raw['input'])
  switch (raw['action']) {
    case 'nc.listRules':
      return { rules: hub.rules }
    case 'nc.listTimelapseRules':
      return { rules: hub.timelapses }
    case 'nc.getConditionCatalog':
      return { catalog: [] }
    case 'nc.listTargetKinds':
      return { kinds: [] }
    case 'nc.getRuleAi':
      return { sections: [] }
    case 'nc.createRule':
    case 'nc.updateRule':
      hub.sent.push(input)
      return saved(RULE, input)
    case 'nc.upsertTimelapseRule':
      hub.sent.push(input)
      return saved(TIMELAPSE, input)
    default:
      throw new Error(`not on this hub: ${String(raw['action'])}`)
  }
}

const client = {
  query: async (cap: string, method: string): Promise<unknown> => {
    if (cap === 'auth') return { id: 'u1', username: 'operator', isAdmin: true }
    if (method === 'listOwnNotifiers') {
      const row = {
        id: 'phone',
        name: 'Phone',
        kind: 'app',
        enabled: true,
        settings: {},
        hidden: [],
        editable: [],
      }
      return { notifiers: [row] }
    }
    if (method === 'listAll') {
      return [
        { id: 101, name: 'Gate', isCamera: true },
        { id: 102, name: 'Lamp', isCamera: false },
      ]
    }
    throw new Error(`not on this hub: ${cap}.${method}`)
  },
  mutate: async (_cap: string, _method: string, raw: Fields): Promise<unknown> => action(raw),
}

vi.mock('@dominevo/viewer-kit', () => {
  const nothing = (): null => null
  const box = (p: TextProps): React.JSX.Element =>
    React.createElement('section', null, p.title, p.children)
  const known: Readonly<Record<string, unknown>> = {
    useKitTheme: () => ({ colors: { warning: 'orange', foregroundSubtle: 'gray' } }),
    useKitLanguage: () => ({ preference: 'en', resolved: 'en' }),
    useConfirm: () => async () => true,
    useCapClient: () => client,
    haptics: { tap: () => undefined, action: () => undefined },
    Section: box,
    KitScreenScroll: box,
    ScreenToolbar: (p: { readonly onBack: () => void }) =>
      React.createElement('button', { onClick: p.onBack }, 'Back'),
    SelectRow: (p: SelectProps) => {
      selects.set(p.label, p)
      return React.createElement('p', null, p.label)
    },
  }
  return new Proxy(known, {
    get: (all, name) =>
      typeof name === 'string' && !(name in all) && name !== 'then'
        ? nothing
        : Reflect.get(all, name),
    has: () => true,
  })
})
vi.mock('react-native', async () => {
  const stub = await import('../../__tests__/host-stubs/react-native.js')
  // The colour is what tells the warning from the hint.
  const Text = (p: {
    readonly children?: React.ReactNode
    readonly style?: { readonly color?: string }
  }) => React.createElement('span', { 'data-color': p.style?.color }, p.children)
  const nothing = (): null => null
  return { ...stub, Text, TextInput: nothing, ActivityIndicator: nothing }
})
/** A new timelapse opens already filled in: what is tested is what its Save does, not the pickers. */
vi.mock('../../form/timelapse-form.js', async (original) => {
  const real = await original<typeof import('../../form/timelapse-form.js')>()
  const filled = { name: 'Yard', deviceIds: [101], targetIds: ['phone'], schedule: WINDOW }
  return { ...real, emptyTimelapseForm: () => ({ ...real.emptyTimelapseForm(), ...filled }) }
})
vi.mock('../DeviceValueField.js', () => ({ DeviceValueField: () => null }))
vi.mock('../ConditionField.js', () => ({
  ConditionField: () => null,
  ScheduleField: () => null,
  TagsInput: () => null,
  TaxonomyMultiSelect: () => null,
}))

let place: HTMLElement
let root: Root
const done = { closed: 0, saved: 0 }

const text = (): string => place.textContent ?? ''
const settle = async (): Promise<void> => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

async function press(label: string): Promise<void> {
  const button = [...place.querySelectorAll('button')].find(
    (el) => el.textContent === label || el.getAttribute('aria-label') === label,
  )
  if (button === undefined) throw new Error(`no button "${label}" in: ${text()}`)
  await act(async () => button.click())
  await settle()
}

function isSelect(value: unknown): value is SelectProps {
  return value !== null && typeof value === 'object' && 'options' in value
}
function row(): SelectProps {
  const drawn = selects.get('Opens on')
  if (!isSelect(drawn)) throw new Error(`no "Opens on" row in: ${text()}`)
  return drawn
}
const option = (value: string): Option | undefined => row().options.find((o) => o.value === value)
async function choose(value: string): Promise<void> {
  await act(async () => row().onChange(value))
}

const callbacks = {
  onClose: (): void => void done.closed++,
  onSaved: (): void => void done.saved++,
}
async function mount(screen: React.ReactNode): Promise<void> {
  await act(async () => root.render(screen))
  await settle()
  await settle()
}
async function openRule(over: Fields = {}): Promise<void> {
  hub.rules = [{ ...RULE, ...over }]
  const { RuleEditorScreen } = await import('../RuleEditorScreen.js')
  await mount(React.createElement(RuleEditorScreen, { ruleId: 'r1', ...callbacks }))
  await press('Advanced')
}
async function openTimelapse(ruleId: string, over: Fields = {}): Promise<void> {
  hub.timelapses = ruleId === 'new' ? [] : [{ ...TIMELAPSE, ...over }]
  const { TimelapseEditorScreen } = await import('../TimelapseEditorScreen.js')
  await mount(React.createElement(TimelapseEditorScreen, { ruleId, ...callbacks }))
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  place = document.createElement('div')
  root = createRoot(place)
  selects.clear()
  Object.assign(hub, { rules: [], timelapses: [], old: false, sent: [] })
  Object.assign(done, { closed: 0, saved: 0 })
})
afterEach(async () => {
  await act(async () => root.unmount())
})

describe('the row in the Advanced tab', () => {
  it('lists four choices; one that is not possible is disabled and says why', async () => {
    await openRule()
    expect(text()).toContain('Opened notification')
    expect(row().options.map((o) => o.label)).toEqual([
      'First attachment',
      'Live',
      'Clip or GIF',
      'Debug tools',
    ])
    expect(row().value).toBe('first')
    expect(option('live')).toMatchObject({ disabled: false })
    expect(option('clip')).toMatchObject({
      disabled: true,
      detail: 'This rule sends neither a clip nor a GIF. Turn them on in the Notification tab.',
    })
    expect(option('debug')).toMatchObject({
      disabled: true,
      detail: 'No destination of this rule has debug tools on.',
    })
  })

  it('a viewer whose list cannot disable a row still cannot choose what is not possible', async () => {
    await openRule()
    await choose('clip')
    expect(row().value).toBe('first')
    await choose('live')
    expect(row().value).toBe('live')
  })

  it('offers the debug tools when a destination has them on', async () => {
    await openRule({ targetOverrides: { phone: { debugTools: true } } })
    expect(option('debug')).toMatchObject({ disabled: false })
  })

  it('live is off once the rule names only devices that are not cameras', async () => {
    await openRule({ conditions: { devices: [102] } })
    expect(option('live')).toMatchObject({
      disabled: true,
      detail: 'This rule is not about a camera.',
    })
  })

  it('saves the choice, and removes it through `clear`', async () => {
    await openRule()
    await choose('live')
    await press('Save changes')
    expect(hub.sent[0]).toMatchObject({ patch: { opensOn: 'live' } })
    expect(done.saved).toBe(1)
  })

  it('removes a stored choice through `clear`', async () => {
    await openRule({ opensOn: 'live' })
    expect(row().value).toBe('live')
    await choose('first')
    await press('Save changes')
    expect(hub.sent[0]).toMatchObject({ clear: ['opensOn'] })
    expect(record(hub.sent[0]?.['patch'])).not.toHaveProperty('opensOn')
  })

  it('a stored choice that stopped being possible stays, with a warning under the row', async () => {
    await openRule({ opensOn: 'clip' })
    expect(row().value).toBe('clip')
    expect(place.querySelector('[data-color="orange"]')?.textContent).toContain(
      'Until that changes it opens on the first attachment.',
    )
  })

  it('a hub that does not know the field: said, and the editor stays open', async () => {
    hub.old = true
    await openRule()
    await choose('live')
    await press('Save changes')
    expect(text()).toContain('saved without it')
    expect(done.saved).toBe(0)
    expect(row().value).toBe('live')
    // What else the save changed is stored: the list behind the editor reads it again.
    await press('Back')
    expect(done).toEqual({ closed: 0, saved: 1 })
  })
})

describe('the row on a timelapse', () => {
  it('offers live and the video, never the debug tools, and saves the choice alone', async () => {
    await openTimelapse('t1')
    expect(option('live')).toMatchObject({ disabled: false })
    expect(option('debug')).toMatchObject({
      disabled: true,
      detail: 'These notifications have no boxes to review.',
    })
    await choose('clip')
    await press('Save changes')
    expect(hub.sent).toEqual([{ ruleId: 't1', patch: { opensOn: 'clip' } }])
    expect(done.saved).toBe(1)
  })

  it('an old hub and a NEW timelapse: the next Save edits the rule it stored', async () => {
    hub.old = true
    await openTimelapse('new')
    await choose('live')
    await press('Create rule')
    expect(text()).toContain('saved without it')
    await press('Save changes')
    expect(hub.sent).toHaveLength(2)
    expect(hub.sent[0]).toHaveProperty('rule')
    expect(hub.sent[1]).toMatchObject({ ruleId: 't1', patch: { opensOn: 'live' } })
  })
})
