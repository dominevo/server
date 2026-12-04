/**
 * WS-Discovery: ONE UDP responder for the whole addon. An NVR's multicast Probe is answered with
 * one ProbeMatch datagram per exposed device (each carrying that device's own XAddr), and Hello /
 * Bye are announced when a device is exposed or unexposed.
 */
import { createSocket, type Socket } from 'node:dgram'
import { randomUUID } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { escXml, valueOf } from './soap.js'

export const WS_DISCOVERY_PORT = 3702
export const WS_DISCOVERY_GROUP = '239.255.255.250'
const TYPE = 'dn:NetworkVideoTransmitter'
const NS_DISCOVERY = 'http://schemas.xmlsoap.org/ws/2005/04/discovery'
const NS_ADDRESSING = 'http://schemas.xmlsoap.org/ws/2004/08/addressing'

export interface DiscoveredDevice {
  readonly deviceId: number
  /** The device's uuid, without the `urn:uuid:` prefix. */
  readonly uuid: string
  readonly xaddr: string
  readonly scopes: readonly string[]
}

export interface DiscoveryOptions {
  readonly logger: IScopedLogger
  /** UDP port to bind; 0 = ephemeral (specs). */
  readonly port?: number
  /** Multicast group to join and announce on; null = unicast only (specs). */
  readonly group?: string | null
  readonly bindAddress?: string
}

function envelope(action: string, header: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="${NS_ADDRESSING}" xmlns:d="${NS_DISCOVERY}" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">
<e:Header><w:MessageID>urn:uuid:${randomUUID()}</w:MessageID><w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action>${NS_DISCOVERY}/${action}</w:Action>${header}</e:Header>
<e:Body>${body}</e:Body></e:Envelope>`
}

function endpointOf(device: DiscoveredDevice): string {
  return `<w:EndpointReference><w:Address>urn:uuid:${device.uuid}</w:Address></w:EndpointReference><d:Types>${TYPE}</d:Types><d:Scopes>${escXml(device.scopes.join(' '))}</d:Scopes><d:XAddrs>${escXml(device.xaddr)}</d:XAddrs><d:MetadataVersion>1</d:MetadataVersion>`
}

/** True when a Probe asks for (or does not restrict) the transmitter type. */
export function probeMatches(xml: string): boolean {
  if (!/<(?:[A-Za-z0-9_]+:)?Probe[\s>/]/.test(xml)) return false
  const types = valueOf(xml, 'Types')
  return types === null || types.length === 0 || types.includes('NetworkVideoTransmitter')
}

export class Discovery {
  private readonly devices = new Map<string, DiscoveredDevice>()
  private socket: Socket | null = null
  private boundPort = 0

  constructor(private readonly options: DiscoveryOptions) {}

  get port(): number {
    return this.boundPort
  }

  async start(): Promise<void> {
    if (this.socket !== null) return
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    socket.on('message', (msg, rinfo) =>
      this.onProbe(msg.toString('utf8'), rinfo.address, rinfo.port),
    )
    socket.on('error', (err) =>
      this.options.logger.warn('WS-Discovery socket error', { meta: { error: err.message } }),
    )
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(this.options.port ?? WS_DISCOVERY_PORT, this.options.bindAddress, () => {
        socket.off('error', reject)
        resolve()
      })
    })
    const group = this.options.group === undefined ? WS_DISCOVERY_GROUP : this.options.group
    if (group !== null) {
      try {
        socket.addMembership(group)
      } catch (err) {
        this.options.logger.warn('WS-Discovery could not join the multicast group', {
          meta: { group, error: err instanceof Error ? err.message : String(err) },
        })
      }
    }
    this.boundPort = socket.address().port
    this.socket = socket
  }

  add(device: DiscoveredDevice): void {
    this.devices.set(device.uuid, device)
    this.announce('Hello', device)
  }

  remove(uuid: string): void {
    const device = this.devices.get(uuid)
    if (device === undefined) return
    this.devices.delete(uuid)
    this.announce('Bye', device)
  }

  get size(): number {
    return this.devices.size
  }

  async stop(): Promise<void> {
    const socket = this.socket
    if (socket === null) return
    for (const device of this.devices.values()) this.announce('Bye', device)
    this.devices.clear()
    this.socket = null
    await new Promise<void>((resolve) => socket.close(() => resolve()))
  }

  private onProbe(xml: string, address: string, port: number): void {
    if (!probeMatches(xml)) return
    const relatesTo = valueOf(xml, 'MessageID')
    for (const device of this.devices.values()) {
      const header = relatesTo === null ? '' : `<w:RelatesTo>${escXml(relatesTo)}</w:RelatesTo>`
      const message = envelope(
        'ProbeMatches',
        header,
        `<d:ProbeMatches><d:ProbeMatch>${endpointOf(device)}</d:ProbeMatch></d:ProbeMatches>`,
      )
      this.socket?.send(message, port, address, (err) => {
        if (err !== null) {
          this.options.logger.warn('WS-Discovery reply failed', {
            tags: { deviceId: device.deviceId },
            meta: { error: err.message },
          })
        }
      })
    }
  }

  private announce(kind: 'Hello' | 'Bye', device: DiscoveredDevice): void {
    const group = this.options.group === undefined ? WS_DISCOVERY_GROUP : this.options.group
    if (group === null || this.socket === null) return
    const body =
      kind === 'Hello'
        ? `<d:Hello>${endpointOf(device)}</d:Hello>`
        : `<d:Bye><w:EndpointReference><w:Address>urn:uuid:${device.uuid}</w:Address></w:EndpointReference></d:Bye>`
    this.socket.send(envelope(kind, '', body), WS_DISCOVERY_PORT, group, (err) => {
      if (err !== null) {
        this.options.logger.debug('WS-Discovery announce failed', {
          tags: { deviceId: device.deviceId },
          meta: { error: err.message },
        })
      }
    })
  }
}
