/**
 * `listDeviceConsumers` — one camera's live consumers as ONE flat list.
 *
 * A camera is held by several brokers (one per published stream, a derived one,
 * an egress leg per transcode) and by session planes that own no broker (the
 * watch live image, the talk lease). The operator's question is "who is keeping
 * this camera busy?", and walking brokers to answer it is how a HomeKit leg
 * turned into an anonymous `Lavf` row on one broker and a WebRTC row on another.
 * This module only FLATTENS what the brokers already list; it keeps no state, so
 * an ended session cannot linger here.
 */
import type { BrokerClients, DeviceConsumer } from '@dominevo/types'

export type DeviceConsumerRole = DeviceConsumer['brokerRole']

/** A broker's own listing plus what role it plays for the camera. */
export interface BrokerClientsOfDevice {
  readonly brokerId: string
  readonly role: DeviceConsumerRole
  readonly clients: BrokerClients
}

export function flattenBrokerClients(input: BrokerClientsOfDevice): readonly DeviceConsumer[] {
  const { brokerId, role, clients } = input
  const out: DeviceConsumer[] = []
  for (const c of clients.rtsp) {
    out.push({
      id: `${brokerId}#rtsp:${c.sessionId}`,
      brokerId,
      brokerRole: role,
      channel: 'rtsp',
      attribution: c.attribution,
      since: c.connectedAt,
      killable: { channel: 'rtsp', handle: c.sessionId },
    })
  }
  for (const c of clients.encoded) {
    out.push({
      id: `${brokerId}#encoded:${c.id}`,
      brokerId,
      brokerRole: role,
      channel: 'encoded',
      attribution: c.attribution,
      since: c.subscribedAt,
    })
  }
  for (const c of clients.audio) {
    out.push({
      id: `${brokerId}#audio:${c.tag}:${String(c.subscribedAt)}`,
      brokerId,
      brokerRole: role,
      channel: 'audio',
      attribution: { kind: 'pipeline', label: c.tag, media: 'audio' },
      since: c.subscribedAt,
      killable: { channel: 'audio', handle: c.tag },
    })
  }
  return out
}

/** Oldest first, then id, so two reads of one state render the same list. */
export function sortDeviceConsumers(list: readonly DeviceConsumer[]): readonly DeviceConsumer[] {
  return list.toSorted((a, b) => a.since - b.since || a.id.localeCompare(b.id))
}

/** A plane that holds a camera without owning a broker: the consumers it holds for `deviceId`. */
export type SessionConsumerSource = (deviceId: number) => readonly DeviceConsumer[]
