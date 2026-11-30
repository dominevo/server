/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { render, screen } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CamerasOverview } from '../CamerasOverview'
import { EventCategory, type CameraStatus } from '@dominevo/types'

expect.extend(jestDomMatchers)

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockUseDeviceList = vi.fn()
const mockGetCameraStatuses = vi.fn()
const mockStatusQueryOptions = vi.fn()
const mockEventInvalidation = vi.fn()

// Path is relative to THIS test file's location in __tests__/:
// 4 levels up to reach src/ (cameras → pipeline → components → src).
vi.mock('../../../../hooks/useDevice', () => ({
  useDeviceList: () => mockUseDeviceList(),
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    Button: actual.Button,
    formatNumeric: actual.formatNumeric,
    Input: actual.Input,
    Select: actual.Select,
    FileInput: actual.FileInput,
    Textarea: actual.Textarea,
    Checkbox: actual.Checkbox,
    Slider: actual.Slider,
    Radio: actual.Radio,
    useUiText: () => (_key: string, fallback: string | { other: string }) =>
      typeof fallback === 'string' ? fallback : fallback.other,
    usePipelineOrchestratorGetCameraStatuses: (_input: unknown, options: unknown) => {
      mockStatusQueryOptions(options)
      return mockGetCameraStatuses()
    },
    useEventInvalidation: (...args: readonly unknown[]) => {
      mockEventInvalidation(...args)
      return { pending: false, refreshNow: () => undefined }
    },
    useDeviceManagerListAll: () => ({ data: undefined }),
    useClusterNodes: () => ({ nodes: [{ id: 'hub', name: 'hub', isOnline: true }] }),
    useLiveEvent: () => undefined,
    useAddonSettingsGetDeviceSettings: () => ({ data: null }),
    usePipelineOrchestratorResolvePipeline: () => ({ data: { steps: [], audio: null } }),
    usePipelineOrchestratorAssignPipeline: () => ({ mutate: vi.fn(), isPending: false }),
    usePipelineOrchestratorUnassignPipeline: () => ({ mutate: vi.fn(), isPending: false }),
    getPhaseVisual: (phase: string) => ({
      label: phase,
      textColor: '',
      badgeClass: '',
      dotClass: '',
      icon: 'Activity',
    }),
    PhaseIcon: () => null,
  }
})

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeDevice(id: number, name: string, isCamera = true) {
  return {
    id,
    stableId: `stable-${id}`,
    addonId: 'addon-reolink',
    type: 'camera',
    name,
    parentDeviceId: null,
    online: true,
    features: [] as readonly string[],
    isCamera,
    config: {},
  }
}

function makeStatus(deviceId: number, opts: { actualFps?: number } = {}): CameraStatus {
  const { actualFps = 4.8 } = opts
  return {
    deviceId,
    fetchedAt: Date.now(),
    switchedOff: [],
    degraded: [],
    assignment: {
      detectionNodeId: 'node-a',
      decoderNodeId: 'node-a',
      audioNodeId: null,
      sourceNodeId: 'hub',
      pinned: { detection: false, decoder: false, audio: false },
      reasons: {},
    },
    source: {
      streams: [
        { camStreamId: 'main', codec: 'h264', width: 1920, height: 1080, fps: 15, kind: 'main' },
      ],
    },
    broker: {
      profiles: [
        {
          profile: 'high',
          status: 'streaming',
          codec: 'h264',
          width: 1920,
          height: 1080,
          subscribers: 1,
          inFps: 15,
        },
      ],
      webrtcSessions: 0,
      rtspRestream: true,
    },
    decoder: { nodeId: 'node-a' },
    motion: { enabled: true, fps: 4 },
    detection: {
      nodeId: 'node-a',
      engine: { backend: 'coreml', device: 'ane' },
      phase: 'active',
      configuredFps: 5,
      actualFps,
      queueDepth: 0,
      avgInferenceMs: 12,
      provisioning: { state: 'ready' },
    },
    audio: null,
    recording: null,
  }
}

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CamerasOverview refreshToken={0} />
    </QueryClientProvider>,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CamerasOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders one card per camera device', () => {
    mockUseDeviceList.mockReturnValue({
      data: [makeDevice(1, 'Front Door'), makeDevice(2, 'Back Yard'), makeDevice(3, 'NVR', false)],
      isLoading: false,
    })
    mockGetCameraStatuses.mockReturnValue({
      data: [makeStatus(1), makeStatus(2)],
      isLoading: false,
    })

    renderOverview()

    expect(screen.getByText('Front Door')).toBeInTheDocument()
    expect(screen.getByText('Back Yard')).toBeInTheDocument()
    expect(screen.queryByText('NVR')).not.toBeInTheDocument()
  })

  it('shows an empty state when no cameras exist', () => {
    mockUseDeviceList.mockReturnValue({ data: [], isLoading: false })
    mockGetCameraStatuses.mockReturnValue({ data: [], isLoading: false })

    renderOverview()

    expect(screen.getByText('No cameras found')).toBeInTheDocument()
  })

  it('surfaces the black-hole signature loudly and sorts the broken camera first', () => {
    mockUseDeviceList.mockReturnValue({
      data: [makeDevice(1, 'Aaa Healthy'), makeDevice(2, 'Zzz Broken')],
      isLoading: false,
    })
    mockGetCameraStatuses.mockReturnValue({
      data: [makeStatus(1), makeStatus(2, { actualFps: 0 })],
      isLoading: false,
    })

    renderOverview()

    // The problem banner is visible…
    expect(screen.getByRole('alert')).toHaveTextContent(/black-hole/i)
    // …and the broken camera renders BEFORE the healthy one despite its name.
    const articles = screen.getAllByRole('article')
    expect(articles[0]).toHaveAccessibleName('Zzz Broken pipeline status')
    expect(articles[1]).toHaveAccessibleName('Aaa Healthy pipeline status')
  })

  it('renders detection runtime numbers from the polled status', () => {
    mockUseDeviceList.mockReturnValue({ data: [makeDevice(1, 'Cam')], isLoading: false })
    mockGetCameraStatuses.mockReturnValue({ data: [makeStatus(1)], isLoading: false })

    renderOverview()

    // 4.8 actual / 5 configured fps from the fixture.
    expect(screen.getByText('4.8')).toBeInTheDocument()
    expect(screen.getByText(/5 configured/)).toBeInTheDocument()
  })

  it('an active camera whose frames reach the detector shows no issue and no shared-memory rows', () => {
    // The status the hub serves today: the decoder block names the node only.
    mockUseDeviceList.mockReturnValue({ data: [makeDevice(1, 'Cam')], isLoading: false })
    mockGetCameraStatuses.mockReturnValue({ data: [makeStatus(1)], isLoading: false })

    renderOverview()

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/shared-memory/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/^SHM/)).not.toBeInTheDocument()
    expect(screen.queryByText('Sessions')).not.toBeInTheDocument()
  })

  // The roster was a 5 s poll of the whole fleet's status. It now follows the
  // events that move a camera, with a slow poll left as the fallback.
  it('follows camera events instead of polling the fleet status every 5 s', () => {
    mockUseDeviceList.mockReturnValue({ data: [], isLoading: false })
    mockGetCameraStatuses.mockReturnValue({ data: [], isLoading: false })
    renderOverview()

    const [path, categories, options] = mockEventInvalidation.mock.calls[0] ?? []
    expect(path).toEqual(['pipelineOrchestrator', 'getCameraStatuses'])
    expect(categories).toEqual(
      expect.arrayContaining([
        EventCategory.PipelineCameraAssigned,
        EventCategory.PipelineCameraUnassigned,
        EventCategory.DeviceOnline,
        EventCategory.DeviceOffline,
        EventCategory.RecordingStopped,
      ]),
    )
    // The 1 Hz snapshot is rendered straight from the event: it must not drive a refetch.
    expect(categories).not.toContain(EventCategory.PipelineCameraMetricsSnapshot)
    expect(options).toMatchObject({ initial: false })

    const queryOptions: unknown = mockStatusQueryOptions.mock.calls[0]?.[0]
    expect(queryOptions).toEqual({ refetchInterval: 30_000 })
  })
})
