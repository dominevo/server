/**
 * The boot order (planning#1659): the centre is built BEFORE the artifact plane is served, so what
 * the centre is given must ask for the plane when it is used, not hold the one of that moment.
 */
import { expect, it, vi } from 'vitest'
import type { NotificationCenterDeps } from '../../../notification-center/center-deps.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import type { AnalyticsApi, AnalyticsStores } from '../boot-types.js'
import { BuildNotificationCenter } from '../build-notification-center.js'

const built = vi.hoisted((): { deps: NotificationCenterDeps | null } => ({ deps: null }))
vi.mock('../../../notification-center/index.js', () => ({
  NotificationCenter: class {
    readonly deviceReportStore = { load: async (): Promise<void> => undefined }
    constructor(deps: NotificationCenterDeps) {
      built.deps = deps
    }
    async start(): Promise<void> {}
  },
}))

it('a device report publishes its chart on a plane served after the centre was built', async () => {
  const publishIndexed = vi.fn(async () => ({ artifactId: 'a1' }))
  let plane: { readonly publishIndexed: typeof publishIndexed } | null = null
  let center: unknown = null
  const api: AnalyticsApi = Object.create(null)
  const stores: AnalyticsStores = Object.create(null)
  const ctx = { logger: makeSilentLogger(), settings: {}, records: {}, api, deps: {} }
  await new BuildNotificationCenter(
    Object.assign(Object.create(null), {
      ctx: () => ctx,
      ctxIfReady: () => ctx,
      notificationCenter: () => center,
      setNotificationCenter: (value: unknown) => {
        center = value
      },
      isPostProcessingNode: () => true,
      ncArtifactPlane: () => plane,
      ncDeliveryIndex: () => ({}),
      buildTimelapsePorts: () => ({}),
      buildSummaryPorts: () => ({}),
      wireAlarmPanel: () => undefined,
      serveNcActionPlane: async () => undefined,
    }),
  ).buildNotificationCenter(api, makeSilentLogger(), stores)

  const publisher = built.deps?.deviceReportChartPublisher
  expect(publisher?.()).toBeUndefined()
  plane = { publishIndexed }
  const meta = { kind: 'event-still' as const, deviceId: 1, deviceIds: [1], capturedAt: 1 }
  await expect(publisher?.()?.(new Uint8Array([1]), 'image/png', meta)).resolves.toEqual({
    artifactId: 'a1',
  })
})
