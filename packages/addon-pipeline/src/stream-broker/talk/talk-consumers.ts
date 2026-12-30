/**
 * The talk lease as a consumer of the camera: one talker per speaker, going UP
 * (towards the camera). Both ways in take the same lease — a watch's push-to-talk
 * session and the WebRTC `TalkbackBridge` — so reading the lease sees every
 * two-way audio there is, with no second list to keep in step.
 */
import type { DeviceConsumer } from '@dominevo/types'
import type { TalkLeases } from './talk-lease.js'

export function talkLeaseConsumers(
  leases: TalkLeases,
  deviceId: number,
): readonly DeviceConsumer[] {
  const held = leases.describe(deviceId)
  if (held === null) return []
  return [
    {
      id: `talk#${String(deviceId)}:${held.holder}`,
      brokerId: 'talk',
      brokerRole: 'session',
      channel: 'talk',
      attribution: {
        kind: 'talk',
        label: held.holder,
        direction: 'up',
        media: 'audio',
        transport: 'passthrough',
      },
      since: held.since,
    },
  ]
}
