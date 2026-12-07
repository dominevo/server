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
  linkedTriggerValues,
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
  return { id, name, code: generateAutomationBlock({ name, recipe }), updatedAt: 1 }
}

function linkedTriggerBlock() {
  const template = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
  if (template === undefined) throw new Error('the built-in is gone')
  const out = expandInstance(
    LINKED_TRIGGER_TEMPLATE_ID,
    template.payload,
    linkedTriggerValues({
      targetDeviceId: 5,
      action: 'toggle',
      sources: [{ kind: 'device-fired', deviceId: 7, eventIds: ['PRESS_SHORT'] }],
    }),
    'Plug to light',
    true,
  )
  if (!out.ok || out.input.code === undefined) throw new Error('no linked trigger code')
  return { id: 'blk-link', name: 'Plug to light', code: out.input.code, updatedAt: 1 }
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
          block('a-act', 'By action', { when: becomes(99), actions: [turnOn(7)] }),
          block('a-none', 'Unrelated', { when: becomes(99), actions: [turnOn(98)] }),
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
          block('a-act', 'By action', { when: becomes(99), actions: [turnOn(7)] }),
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
