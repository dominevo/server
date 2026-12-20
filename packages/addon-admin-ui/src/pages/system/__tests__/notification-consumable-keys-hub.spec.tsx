/**
 * planning#1135 review — the consumable-key pickers on a hub that cannot keep
 * them, and on devices whose consumables could not be read.
 *
 * What an operator pays for when it breaks: "only the food tank" saved on a hub
 * whose router strips the key, so the rule fires for EVERY consumable; and a
 * failed read shown as "no consumables" (D315).
 */
import { NcRuleInputSchema } from '@dominevo/types'
import type { System } from '@dominevo/sdk'
import { SystemProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HUB_CONSUMABLE_KEYS_PROBE, hubConsumableKeysVerdictOf } from '../hub-rule-schema-probe'
import { SystemEventField } from '../notification-system-event-field'
import { fakePickableEntities } from '../../../test-setup/pickable-entities-fake'

const mockPreviewSummary = vi.fn((): Promise<unknown> => Promise.resolve({}))
const mockCarriers = vi.fn((): Promise<number[]> => Promise.resolve([]))

function renderField(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const system = {
    trpcClient: {
      nodes: { directory: { query: () => Promise.resolve({ nodes: [], complete: true }) } },
      addons: { listPackages: { query: () => Promise.resolve([]) } },
      notificationRules: {
        previewTemplate: { mutate: () => Promise.resolve({ title: null, body: 'x', unknown: [] }) },
        previewStateSummary: { mutate: mockPreviewSummary },
      },
      deviceManager: {
        listDeviceIdsByCaps: { query: mockCarriers },
        getBindings: { query: () => Promise.resolve({ entries: [] }) },
      },
      pickableEntities: fakePickableEntities(),
      deviceState: { getCapSlice: { query: () => Promise.resolve(null) } },
    },
  } as unknown as System
  render(
    <QueryClientProvider client={client}>
      <SystemProvider system={system}>
        <MemoryRouter>
          <SystemEventField
            family="device-events"
            value={{ kinds: ['device-consumable-low'] }}
            cameras={[]}
            allDevices={[]}
            fleet={{ state: 'answered', devices: [] }}
            savedHadDevices={false}
            onChange={vi.fn()}
            scheduleOnly={false}
          />
        </MemoryRouter>
      </SystemProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockPreviewSummary.mockReset()
  mockCarriers.mockReset()
  mockCarriers.mockResolvedValue([])
})

describe('hub consumable-keys probe', () => {
  it('is a rule the schema refuses ONLY because of the consumable key', () => {
    const withoutKeys = {
      ...HUB_CONSUMABLE_KEYS_PROBE,
      conditions: { systemEvent: { kinds: ['device-consumable-low' as const] } },
    }
    expect(NcRuleInputSchema.safeParse(withoutKeys).success).toBe(true)
    const refused = NcRuleInputSchema.safeParse(HUB_CONSUMABLE_KEYS_PROBE)
    expect(refused.success).toBe(false)
    expect(JSON.stringify(refused.error?.issues.map((i) => i.path))).toContain('consumableKeys')
  })

  it('reads an accepted probe as outdated and a refusal naming the key as current', () => {
    expect(hubConsumableKeysVerdictOf('success', null)).toBe('outdated')
    const refusal = { data: { code: 'BAD_REQUEST' }, message: 'path: ["consumableKeys", 0]' }
    expect(hubConsumableKeysVerdictOf('error', refusal)).toBe('current')
  })

  it('never calls a failure that says nothing about the key "outdated"', () => {
    expect(
      hubConsumableKeysVerdictOf('error', { data: { code: 'BAD_REQUEST' }, message: 'x' }),
    ).toBe('unknown')
    expect(hubConsumableKeysVerdictOf('error', new Error('offline'))).toBe('unknown')
    expect(hubConsumableKeysVerdictOf('pending', null)).toBe('pending')
  })
})

describe('consumable-key pickers', () => {
  it('warns that the hub would drop the filters when its router accepts the probe', async () => {
    mockPreviewSummary.mockResolvedValue({})
    renderField()
    expect(await screen.findByTestId('system-event-consumable-keys-hub-outdated')).toBeTruthy()
  })

  it('says nothing when the router refuses the invalid key (it knows the field)', async () => {
    mockPreviewSummary.mockRejectedValue({
      data: { code: 'BAD_REQUEST' },
      message: 'path: ["consumableKeys", 0]',
    })
    renderField()
    await waitFor(() => expect(mockPreviewSummary).toHaveBeenCalled())
    expect(screen.queryByTestId('system-event-consumable-keys-hub-outdated')).toBeNull()
  })

  it('shows an unknown state, not an empty list, when the devices cannot be read', async () => {
    mockPreviewSummary.mockResolvedValue({})
    mockCarriers.mockRejectedValue(new Error('hub unreachable'))
    renderField()
    expect(await screen.findByTestId('system-event-consumable-keys-unknown')).toBeTruthy()
  })

  it('shows no unknown state when the answer was simply empty', async () => {
    mockPreviewSummary.mockResolvedValue({})
    renderField()
    await waitFor(() => expect(mockCarriers).toHaveBeenCalled())
    expect(screen.queryByTestId('system-event-consumable-keys-unknown')).toBeNull()
  })
})
