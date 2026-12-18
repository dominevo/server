/**
 * "Used by" lists the automations that name the device in a trigger, a
 * condition or an action target — one row per automation, linked to its
 * editor — leaves out the linked trigger that stores a Customize link (it is
 * already a "Trigger" row), and says so when the automations could not be read.
 */
import {
  type AutomationRecipe,
  builtinAutomationTemplate,
  DeviceType,
  generateAutomationBlock,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerActionValues,
} from '@dominevo/types'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { expandInstance } from '../../../../../pages/build/templates/template-values'

const DEVICE = {
  id: 7,
  name: 'Plug',
  addonId: 'x',
  stableId: 'src',
  type: DeviceType.Switch,
  location: '',
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
}

const isOn = (deviceId: number) => ({
  kind: 'device-is' as const,
  deviceId,
  cap: 'power-switch',
  fieldPath: 'on',
  operator: 'eq' as const,
  value: true,
})
const becomes = (deviceId: number) => ({
  kind: 'device-becomes' as const,
  deviceId,
  cap: 'motion',
  fieldPath: 'detected',
  becomes: true,
})
const turnOn = (id: number) => ({
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids: [id] },
  actionId: 'alarm.arm.away',
})
const wait = { kind: 'wait' as const, seconds: 1 }

function block(id: string, name: string, recipe: AutomationRecipe) {
  return {
    id,
    name,
    code: generateAutomationBlock({ name, recipe }),
    updatedAt: 1,
  }
}

function linkedTriggerBlock() {
  const template = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
  if (template === undefined) throw new Error('the built-in is gone')
  const out = expandInstance(
    LINKED_TRIGGER_TEMPLATE_ID,
    template.payload,
    linkedTriggerActionValues({
      targetDeviceId: 5,
      action: { actionId: 'switch.toggle' },
      sources: [{ kind: 'device-fired', deviceId: 7, eventIds: ['PRESS_SHORT'] }],
    }),
    'Plug to light',
    true,
  )
  if (!out.ok || out.input.code === undefined) throw new Error('no linked trigger code')
  return {
    id: 'blk-link',
    name: 'Plug to light',
    code: out.input.code,
    updatedAt: 1,
  }
}

const listed = vi.hoisted((): { current: { data?: unknown; isError: boolean; error?: Error } } => ({
  current: { isError: false },
}))
const refetch = vi.fn(async () => undefined)

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    trpc: {
      useUtils: () => ({}),
      useQueries: () => [],
    },
    useCoreBlocksList: () => ({ ...listed.current, refetch }),
    useCoreBlocksListCompositions: () => ({
      data: { state: 'loaded', views: [] },
      isError: false,
      refetch,
    }),
    useCoreBlocksListTemplateInstances: () => ({
      data: { instances: [] },
      isError: false,
      refetch,
    }),
    useCoreBlocksUpdateComposition: () => ({ mutateAsync: vi.fn() }),
    useCoreBlocksUpdate: () => ({ mutateAsync: vi.fn() }),
    useCoreBlocksDelete: () => ({ mutateAsync: vi.fn() }),
    useRemoteSetConfig: () => ({ mutateAsync: vi.fn() }),
    useMediaPlayerCommandsSetCommands: () => ({ mutateAsync: vi.fn() }),
  }
})
vi.mock('../../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({ kind: 'known', value: [] }),
}))
vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({ kind: 'known', value: new Map() }),
}))
vi.mock('../../customize-draft', () => ({ useDraftSection: () => undefined }))
const { useUsedBy } = await import('../UsedByRows')

async function entriesOfDevice() {
  const hook = renderHook(() => useUsedBy(DEVICE))
  await waitFor(() => expect(hook.result.current.lines.length).toBeGreaterThan(0))
  return hook.result.current.lines.flatMap((l) => (l.kind === 'usedByEntry' ? [l.entry] : []))
}

const readsViaExpression = (stableId: string, addonId?: string) => ({
  kind: 'expression' as const,
  expr: 'a',
  bindings: {
    a: {
      kind: 'global' as const,
      sourceStableId: stableId,
      ...(addonId === undefined ? {} : { addonId }),
      cap: 'power-switch',
      fieldPath: 'on',
    },
  },
})

/** The roles of a recipe, read through the same path the table uses. */
async function rolesOf(recipe: AutomationRecipe): Promise<readonly string[]> {
  listed.current = {
    isError: false,
    data: { blocks: [block('b', 'B', recipe)] },
  }
  const entries = await entriesOfDevice().catch(() => [])
  return entries[0]?.detail.split(', ') ?? []
}

describe('Used by: where the device is named', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('a repeat over devices', async () => {
    expect(
      await rolesOf({
        when: { kind: 'manual' },
        actions: [
          {
            kind: 'repeat',
            loop: { by: 'forEach', target: { kind: 'devices', ids: [7] } },
            steps: [wait],
          },
        ],
      }),
    ).toEqual(['action'])
  })

  it('a detection trigger lists its cameras', async () => {
    expect(
      await rolesOf({
        when: {
          kind: 'detection',
          subjects: [{ macro: 'person' }],
          deviceIds: [3, 7],
        },
        actions: [wait],
      }),
    ).toEqual(['trigger'])
  })

  it('a command inside a choose branch and inside a parallel', async () => {
    expect(
      await rolesOf({
        when: { kind: 'manual' },
        actions: [
          {
            kind: 'choose',
            branches: [{ if: isOn(99), steps: [turnOn(7)] }],
          },
        ],
      }),
    ).toEqual(['action'])
    expect(
      await rolesOf({
        when: { kind: 'manual' },
        actions: [{ kind: 'parallel', steps: [wait, turnOn(7)] }],
      }),
    ).toEqual(['action'])
  })

  it('a wait-until condition', async () => {
    expect(
      await rolesOf({
        when: { kind: 'manual' },
        actions: [
          {
            kind: 'wait-until',
            when: isOn(7),
            timeoutS: 5,
            onTimeout: 'continue',
          },
        ],
      }),
    ).toEqual(['condition'])
  })

  it('an expression binding reads the device by stableId and addon, not by id', async () => {
    expect(
      await rolesOf({
        when: {
          kind: 'all',
          children: [{ kind: 'manual' }, readsViaExpression('src', 'x')],
        },
        actions: [wait],
      }),
    ).toEqual(['condition'])
    expect(
      await rolesOf({
        when: {
          kind: 'all',
          children: [{ kind: 'manual' }, readsViaExpression('src')],
        },
        actions: [wait],
      }),
    ).toEqual(['condition'])
  })

  it('an expression binding of another addon or another device is not this device', async () => {
    expect(
      await rolesOf({
        when: {
          kind: 'all',
          children: [{ kind: 'manual' }, readsViaExpression('src', 'other')],
        },
        actions: [wait],
      }),
    ).toEqual([])
    expect(
      await rolesOf({
        when: {
          kind: 'all',
          children: [{ kind: 'manual' }, readsViaExpression('elsewhere', 'x')],
        },
        actions: [wait],
      }),
    ).toEqual([])
  })

  it('a domain target is resolved at run time and not listed', async () => {
    expect(
      await rolesOf({
        when: { kind: 'manual' },
        actions: [
          {
            kind: 'command',
            target: { kind: 'domain', deviceType: DeviceType.Switch },
            actionId: 'alarm.arm.away',
          },
        ],
      }),
    ).toEqual([])
  })

  it('an automation whose recipe cannot be read is reported, never dropped', async () => {
    listed.current = {
      isError: false,
      data: {
        blocks: [
          {
            id: 'bad',
            name: 'Broken one',
            code: 'const AUTOMATION_RECIPE = {not json}',
            updatedAt: 1,
          },
        ],
      },
    }
    const hook = renderHook(() => useUsedBy(DEVICE))
    await waitFor(() => expect(hook.result.current.lines.length).toBeGreaterThan(0))
    const error = hook.result.current.lines.find((l) => l.kind === 'usedByError')
    expect(error?.kind === 'usedByError' ? error.message : '').toMatch(/Broken one/)
  })
})

describe('Used by: automations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lists a device used in a trigger, a condition and an action, once each, with where', async () => {
    listed.current = {
      isError: false,
      data: {
        blocks: [
          block('a-trig', 'By trigger', { when: becomes(7), actions: [wait] }),
          block('a-cond', 'By condition', {
            when: { kind: 'manual' },
            actions: [{ ...wait, if: isOn(7) }],
          }),
          block('a-act', 'By action', {
            when: becomes(99),
            actions: [turnOn(7)],
          }),
          block('a-none', 'Unrelated', {
            when: becomes(99),
            actions: [turnOn(98)],
          }),
        ],
      },
    }
    const entries = await entriesOfDevice()
    expect(entries.map((e) => [e.blockId, e.detail])).toEqual([
      ['a-trig', 'trigger'],
      ['a-cond', 'condition'],
      ['a-act', 'action'],
    ])
  })

  it('one automation naming the device in all three places is one row', async () => {
    listed.current = {
      isError: false,
      data: {
        blocks: [
          block('a-all', 'All three', {
            when: { kind: 'all', children: [becomes(7), isOn(7)] },
            actions: [turnOn(7)],
          }),
        ],
      },
    }
    const entries = await entriesOfDevice()
    expect(entries).toHaveLength(1)
    expect(entries[0]?.detail).toBe('trigger, condition, action')
  })

  it('leaves out the automation that stores a Customize link', async () => {
    listed.current = {
      isError: false,
      data: {
        blocks: [
          linkedTriggerBlock(),
          block('a-act', 'By action', {
            when: becomes(99),
            actions: [turnOn(7)],
          }),
        ],
      },
    }
    const entries = await entriesOfDevice()
    expect(entries.map((e) => e.blockId)).toEqual(['a-act'])
  })

  it('says the automations could not be read instead of showing "not used"', async () => {
    listed.current = { isError: true, error: new Error('hub unreachable') }
    const hook = renderHook(() => useUsedBy(DEVICE))
    await waitFor(() => expect(hook.result.current.lines.length).toBeGreaterThan(0))
    const error = hook.result.current.lines.find((l) => l.kind === 'usedByError')
    expect(error?.kind === 'usedByError' ? error.message : '').toMatch(/hub unreachable/)
  })
})
