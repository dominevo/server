/**
 * A search hit on a CLAIMED addon's setting (planning#897) lands on the generic panel the
 * Addon settings page draws. The scroll target is found by the section id and field key the
 * settings index carries, so the rendered `data-settings-section` / `data-settings-field`
 * must be exactly those, for the addons a feature page also claims.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfigUISchemaWithValues, ScopedSettingsDeclaration } from '@dominevo/types'
import { findSettingsTarget } from '../../../hooks/use-scroll-to-setting'

interface Case {
  readonly addonId: string
  readonly cap: string
  readonly sectionId: string
  readonly fieldKey: string
  readonly label: string
}

const CASES: readonly Case[] = [
  {
    addonId: 'device-history',
    cap: 'device-history',
    sectionId: 'retention',
    fieldKey: 'rawDays',
    label: 'Raw points (days)',
  },
  {
    addonId: 'pipeline-orchestrator',
    cap: 'pipeline-orchestrator',
    sectionId: 'placement',
    fieldKey: 'maxCameras',
    label: 'Max cameras',
  },
]

function formOf(c: Case): ConfigUISchemaWithValues {
  return {
    sections: [
      {
        id: c.sectionId,
        title: c.sectionId,
        fields: [{ type: 'text', key: c.fieldKey, label: c.label, value: '1' }],
      },
    ],
  }
}

let current: Case = CASES[0]
const listScopedSettings = vi.fn(
  async (): Promise<readonly ScopedSettingsDeclaration[]> => [
    { cap: current.cap, scope: 'cluster', sectionIds: [current.sectionId] },
  ],
)
const getScopedSettings = vi.fn(async () => formOf(current))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const noop = () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false })
  return {
    ...actual,
    useSystem: () => ({
      trpcClient: {
        addonSettings: {
          listScopedSettings: { query: listScopedSettings },
          getScopedSettings: { query: getScopedSettings },
        },
        addons: { custom: { mutate: vi.fn() } },
      },
    }),
    useAddonsList: () => ({ data: [{ manifest: { id: current.addonId, name: current.addonId } }] }),
    useAddonSettingsUpdateGlobalSettings: noop,
    useCapCallExecutor: () => ({ execute: async () => [], pending: false }),
    useAddonSettingsUpdateDeviceSettings: noop,
    useDecoderReprobeHwaccel: noop,
    useAudioAnalyzerReprobeAudioEngine: noop,
  }
})

import { NodeAddonsSettingsPanel } from '../NodeAddonsSettingsPanel'

beforeEach(() => vi.clearAllMocks())

describe.each(CASES)('claimed addon $addonId', (c) => {
  it('renders the section id and field key the settings index names', async () => {
    current = c
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <NodeAddonsSettingsPanel
          nodeId="hub"
          addonIds={[c.addonId]}
          level="global"
          emptyMessage="nothing here"
        />
      </QueryClientProvider>,
    )
    await screen.findByText(c.label)
    const target = findSettingsTarget(
      container,
      { section: c.sectionId, field: c.fieldKey, aliases: undefined },
      false,
    )
    expect(target).not.toBeNull()
    expect(target?.getAttribute('data-settings-field')).toBe(c.fieldKey)
    expect(target?.closest(`[data-settings-section="${c.sectionId}"]`)).not.toBeNull()
  })
})
