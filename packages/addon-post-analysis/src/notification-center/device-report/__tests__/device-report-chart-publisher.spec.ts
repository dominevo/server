import { describe, expect, it, vi } from 'vitest'
import { deviceReportChartPublisher } from '../device-report-chart-publisher.js'

describe('deviceReportChartPublisher', () => {
  it('is undefined on a node with no artifact plane, so the producer names the real cause', () => {
    expect(deviceReportChartPublisher(undefined)).toBeUndefined()
    expect(deviceReportChartPublisher(null)).toBeUndefined()
  })

  it('forwards to publishIndexed when the plane exists', async () => {
    const publishIndexed = vi.fn(async () => ({ url: 'https://hub.example/a', artifactId: 'a1' }))
    const publish = deviceReportChartPublisher({ publishIndexed })
    const bytes = new Uint8Array([1])
    const meta = { kind: 'event-still' as const, deviceId: 1, deviceIds: [1], capturedAt: 1 }
    await expect(publish?.(bytes, 'image/png', meta)).resolves.toEqual({
      url: 'https://hub.example/a',
      artifactId: 'a1',
    })
    expect(publishIndexed).toHaveBeenCalledWith(bytes, 'image/png', meta)
  })
})
