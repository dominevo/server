/**
 * Component tests for the per-node server-management section (runtime-
 * updatable node root package + lifecycle actions). This surface was
 * extracted from the former standalone Server-management page and now renders
 * inside each Cluster node card's General tab. Covers:
 *   - the Node.js-runtime version row,
 *   - the per-node Restart action (server-management.restartServer),
 *   - hub = unpinned default routing (no nodeId),
 *   - which image-contract verdicts reach the screen (2026-08-27).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import type { ImageContract } from '@dominevo/types'

const applySpy = vi.fn().mockResolvedValue({ accepted: true, restarting: true })
const restartSpy = vi.fn().mockResolvedValue({ accepted: true, restarting: true })
const rollbackSpy = vi.fn().mockResolvedValue({ accepted: true, restarting: true })
const checkSpy = vi.fn()

/** Mutable across tests — read inside the hoisted `vi.mock` factory. */
const contractHolder = vi.hoisted(() => ({ current: null as ImageContract | null }))

function statusFor(_isHub: boolean) {
  return {
    // Both roles run the single @dominevo/server root (hub vs agent = DOMINEVO_ROLE).
    packageName: '@dominevo/server',
    runningVersion: '1.1.41',
    nodeRuntimeVersion: 'v22.11.0',
    activeVersion: '1.1.41',
    previousVersion: null,
    seedVersion: '1.1.40',
    latestVersion: null,
    updateAvailable: false,
    bootMode: 'data-root' as const,
    updateState: 'idle' as const,
    pendingVersion: null,
    rolledBack: null,
    stateFileCorrupt: false,
    lastCheckedAtMs: null,
    imageContract: contractHolder.current ?? undefined,
  }
}

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    Button: actual.Button,
    Input: actual.Input,
    Select: actual.Select,
    FileInput: actual.FileInput,
    Textarea: actual.Textarea,
    Checkbox: actual.Checkbox,
    Slider: actual.Slider,
    Radio: actual.Radio,
    useServerManagementGetServerPackageStatus: (input: { nodeId?: string } | undefined) => ({
      data: statusFor(input?.nodeId == null),
      isLoading: false,
      isError: false,
    }),
    useServerManagementCheckServerUpdate: () => ({ mutate: checkSpy, isPending: false }),
    useServerManagementApplyServerUpdate: () => ({ mutateAsync: applySpy, isPending: false }),
    useServerManagementRollbackServerUpdate: () => ({ mutateAsync: rollbackSpy, isPending: false }),
    useServerManagementRestartServer: () => ({ mutateAsync: restartSpy, isPending: false }),
    useConfirm: () => vi.fn().mockResolvedValue(true),
  }
})

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  }
})

import { NodeServerManagementSection } from '../NodeServerManagementSection'

const HUB = {
  id: 'hub',
  name: 'Hub',
  isHub: true,
  isOnline: true,
  rootPackage: { name: '@dominevo/server', version: '1.1.41' },
}

describe('NodeServerManagementSection', () => {
  beforeEach(() => {
    applySpy.mockClear()
    restartSpy.mockClear()
    rollbackSpy.mockClear()
    checkSpy.mockClear()
    contractHolder.current = null
  })

  it('shows versions in one compact prospectus (no standalone Image seed row)', () => {
    render(<NodeServerManagementSection node={HUB} />)
    expect(screen.queryByText('Image seed (baked)')).toBeNull()
    expect(screen.getByText('v22.11.0')).toBeTruthy()
    expect(screen.getByText('1.1.40')).toBeTruthy()
    expect(screen.getByText('1.1.41')).toBeTruthy()
  })

  it('Restart action calls server-management restartServer (hub = unpinned)', async () => {
    render(<NodeServerManagementSection node={HUB} />)
    const restartBtn = screen.getByRole('button', { name: /^restart$/i })
    await act(async () => {
      fireEvent.click(restartBtn)
    })
    expect(restartSpy).toHaveBeenCalledTimes(1)
    expect(restartSpy).toHaveBeenCalledWith(undefined)
  })

  it('renders the last-reported version for an offline node', () => {
    render(
      <NodeServerManagementSection
        node={{
          id: 'agent-1',
          name: 'Agent One',
          isHub: false,
          isOnline: false,
          rootPackage: { name: '@dominevo/server', version: '1.1.40' },
        }}
      />,
    )
    expect(screen.getByText('Last reported version')).toBeTruthy()
    expect(screen.getByText('1.1.40')).toBeTruthy()
  })
})

/**
 * The image banner (planning#1678): shown while a newer image is released, whatever the distance,
 * and gone when there is none. A node that still compares its baked server with npm sends no
 * `imageVersion`: its `behind-patch` is what every server update leaves behind, and says nothing.
 */
describe('NodeServerManagementSection — image banner', () => {
  const contract = (over: Partial<ImageContract>): ImageContract => ({
    state: 'behind-patch',
    seedVersion: '1.2.175',
    imageVersion: '0.1.1',
    contractVersion: '0.1.5',
    contractSource: 'registry',
    message: 'the verdict of the node',
    ...over,
  })
  const text = (over: Partial<ImageContract>): string => {
    contractHolder.current = contract(over)
    const { container, unmount } = render(<NodeServerManagementSection node={HUB} />)
    const shown = container.textContent ?? ''
    unmount()
    return shown
  }

  beforeEach(() => {
    contractHolder.current = null
  })

  it('names the released image and the one the node uses', () => {
    for (const state of ['behind-patch', 'behind-series'] as const) {
      expect(text({ state })).toContain('Newer image available: 0.1.5')
      expect(text({ state })).toContain('This node uses image 0.1.1.')
    }
  })

  it('names no version for an image that does not say its own', () => {
    const shown = text({ state: 'behind-series', imageVersion: null })
    expect(shown).toContain('Newer image available: 0.1.5')
    expect(shown).toContain('does not say its version')
  })

  it('of an older node says only a whole release series', () => {
    const old = { imageVersion: undefined, contractVersion: '1.2.179' }
    expect(text({ ...old, state: 'behind-patch' })).not.toMatch(/image/i)
    const shown = text({ ...old, state: 'behind-series' })
    expect(shown).toContain('Container image diverges from the deployment contract')
    expect(shown).toContain('the verdict of the node')
  })

  it('says nothing for in-sync, ahead or unknown', () => {
    for (const state of ['in-sync', 'ahead', 'unknown'] as const) {
      expect(text({ state })).not.toMatch(/image/i)
    }
  })
})
