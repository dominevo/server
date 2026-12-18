/**
 * The Save of "Used by" (D49, D62): the removal is planned on a record read AT
 * Save. A usage the fresh read no longer holds is `gone` — the error is shown
 * and nothing is written — and a second Save has nothing left to write.
 */
import { DeviceType } from '@dominevo/types'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'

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

const composition = (readsSource: boolean) => ({
  target: { kind: 'existing', device: { addonId: 'x', stableId: 'host' } },
  features: [
    {
      kind: 'fields',
      cap: 'battery',
      fields: {
        level: readsSource
          ? {
              kind: 'from',
              source: { addonId: 'x', stableId: 'src' },
              cap: 'battery',
              fieldPath: 'level',
            }
          : {
              kind: 'from',
              source: { addonId: 'x', stableId: 'other' },
              cap: 'battery',
              fieldPath: 'level',
            },
        mark: {
          kind: 'from',
          source: { addonId: 'x', stableId: 'other' },
          cap: 'battery',
          fieldPath: 'level',
        },
      },
    },
  ],
})

const loaded = (readsSource: boolean) => ({
  state: 'loaded',
  views: [
    {
      block: {
        id: 'b1',
        name: 'Host',
        updatedAt: 5,
        source: { kind: 'composition', composition: composition(readsSource) },
      },
    },
  ],
})

/** What the list shows, and what the read taken at Save answers. */
const shown = vi.hoisted((): { current: unknown } => ({ current: undefined }))
const fresh = vi.hoisted((): { current: unknown } => ({ current: undefined }))
const section = vi.hoisted((): { current: { save: () => Promise<string | null> } | null } => ({
  current: null,
}))
const updateComposition = vi.fn(async (_input: unknown) => undefined)
const deleteBlock = vi.fn(async (_input: unknown) => undefined)
const updateBlock = vi.fn(async (_input: unknown) => undefined)
const setRemoteConfig = vi.fn(async (_input: unknown) => ({ status: 'saved' }))
const refetch = vi.fn(async () => undefined)

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    trpc: {
      useUtils: () => ({
        coreBlocks: {
          listCompositions: { fetch: async () => fresh.current },
          listTemplateInstances: { fetch: async () => ({ instances: [] }) },
        },
        mediaPlayerCommands: { getCommands: { fetch: async () => undefined } },
      }),
      useQueries: () => [],
    },
    useCoreBlocksListCompositions: () => ({ data: shown.current, isError: false, refetch }),
    useCoreBlocksList: () => ({ data: { blocks: [] }, isError: false, refetch }),
    useCoreBlocksListTemplateInstances: () => ({
      data: { instances: [] },
      isError: false,
      refetch,
    }),
    useCoreBlocksUpdateComposition: () => ({ mutateAsync: updateComposition }),
    useCoreBlocksUpdate: () => ({ mutateAsync: updateBlock }),
    useCoreBlocksDelete: () => ({ mutateAsync: deleteBlock }),
    useMediaPlayerCommandsSetCommands: () => ({ mutateAsync: setRemoteConfig }),
  }
})
vi.mock('../../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({ kind: 'known', value: [] }),
}))
vi.mock('../../assignments/use-cap-index', () => ({
  useCapIndex: () => ({ kind: 'known', value: new Map() }),
}))
vi.mock('../../customize-draft', () => ({
  useDraftSection: (_id: string, value: { save: () => Promise<string | null> }) => {
    section.current = value
  },
}))
const { useUsedBy } = await import('../UsedByRows')

async function removeFirst() {
  const hook = renderHook(() => useUsedBy(DEVICE))
  await waitFor(() => expect(hook.result.current.lines.length).toBeGreaterThan(0))
  const entry = hook.result.current.lines.flatMap((l) =>
    l.kind === 'usedByEntry' ? [l.entry] : [],
  )[0]
  if (entry === undefined) throw new Error('no usage listed')
  act(() => hook.result.current.remove(entry))
  return hook
}

describe('useUsedBy Save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    shown.current = loaded(true)
  })

  it('writes the plan it made on the read taken at Save, with that read stamp', async () => {
    fresh.current = loaded(true)
    await removeFirst()
    const failure = await act(async () => section.current?.save())
    expect(failure).toBeNull()
    expect(updateComposition).toHaveBeenCalledTimes(1)
    expect(updateComposition).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'b1', expectedUpdatedAt: 5 }),
    )
  })

  it('a usage the fresh read no longer holds is gone: the error shows and nothing is written', async () => {
    fresh.current = loaded(false)
    await removeFirst()
    const failure = await act(async () => section.current?.save())
    expect(failure).toMatch(/Host/)
    expect(updateComposition).not.toHaveBeenCalled()
    expect(deleteBlock).not.toHaveBeenCalled()
    expect(updateBlock).not.toHaveBeenCalled()
  })

  it('a second Save has nothing left to write', async () => {
    fresh.current = loaded(false)
    await removeFirst()
    await act(async () => section.current?.save())
    const again = await act(async () => section.current?.save())
    expect(again).toBeNull()
    expect(updateComposition).not.toHaveBeenCalled()
    expect(deleteBlock).not.toHaveBeenCalled()
  })
})
