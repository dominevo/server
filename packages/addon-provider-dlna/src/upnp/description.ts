import { httpExchange } from '../net/http.js'
import { childOf, childText, parseXml, type XmlElement } from '../net/xml.js'
import { resolveOnHost } from './address.js'
import type { UpnpService } from './soap.js'

export const DESCRIPTION_TIMEOUT_MS = 4_000
const DESCRIPTION_MAX_BYTES = 256 * 1024
const MAX_NAME_LENGTH = 100

/** One media renderer as its description presents it. */
export interface RendererDescription {
  /** The identity: the UDN without `uuid:`, lower case. It stays when the address changes. */
  readonly udn: string
  readonly name: string
  readonly model: string | null
  readonly avTransport: UpnpService
  readonly connectionManager: UpnpService | null
  readonly renderingControl: UpnpService | null
}

const RENDERER_TYPE = /^urn:schemas-upnp-org:device:MediaRenderer:\d+$/i

export async function fetchDocument(url: URL, timeoutMs: number): Promise<XmlElement> {
  const answer = await httpExchange({
    url,
    method: 'GET',
    timeoutMs,
    maxBytes: DESCRIPTION_MAX_BYTES,
  })
  if (answer.status !== 200) throw new Error(`http status ${answer.status}`)
  return parseXml(answer.text)
}

export function normalizeUdn(text: string): string {
  return text
    .trim()
    .replace(/^uuid:/i, '')
    .toLowerCase()
}

/** A name for a person to read: one line, bounded. */
function plainText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH)
}

function devicesOf(device: XmlElement): readonly XmlElement[] {
  const nested = childOf(device, 'deviceList')?.children.filter((c) => c.name === 'device') ?? []
  return [device, ...nested.flatMap(devicesOf)]
}

function serviceOf(device: XmlElement, name: string, base: URL): UpnpService | null {
  const wanted = new RegExp(`^urn:schemas-upnp-org:service:${name}:\\d+$`)
  for (const service of childOf(device, 'serviceList')?.children ?? []) {
    const type = childText(service, 'serviceType')
    if (!wanted.test(type)) continue
    const controlUrl = resolveOnHost(base, childText(service, 'controlURL'))
    if (controlUrl === null) continue
    return { type, controlUrl, scpdUrl: resolveOnHost(base, childText(service, 'SCPDURL')) }
  }
  return null
}

/**
 * The media renderers of a description. One without an identity, or that takes no playback commands
 * on its own host, is not one the hub can drive and is left out.
 */
export function renderersOf(document: XmlElement, location: URL): readonly RendererDescription[] {
  const root = childOf(document, 'device')
  if (root === undefined) return []
  const base = resolveOnHost(location, childText(document, 'URLBase')) ?? location
  return devicesOf(root)
    .filter((device) => RENDERER_TYPE.test(childText(device, 'deviceType')))
    .flatMap((device) => {
      const udn = normalizeUdn(childText(device, 'UDN'))
      const avTransport = serviceOf(device, 'AVTransport', base)
      if (udn === '' || avTransport === null) return []
      const model = plainText(childText(device, 'modelName'))
      const name = plainText(childText(device, 'friendlyName'))
      return [
        {
          udn,
          name: name !== '' ? name : model !== '' ? model : 'DLNA',
          model: model === '' ? null : model,
          avTransport,
          connectionManager: serviceOf(device, 'ConnectionManager', base),
          renderingControl: serviceOf(device, 'RenderingControl', base),
        },
      ]
    })
}

export async function describeRenderers(
  location: URL,
  timeoutMs: number = DESCRIPTION_TIMEOUT_MS,
): Promise<readonly RendererDescription[]> {
  return renderersOf(await fetchDocument(location, timeoutMs), location)
}
