/** SOAP 1.2 plumbing: the envelope, faults, and reading the requested operation. */

export const NS = {
  device: 'http://www.onvif.org/ver10/device/wsdl',
  media: 'http://www.onvif.org/ver10/media/wsdl',
  ptz: 'http://www.onvif.org/ver20/ptz/wsdl',
  events: 'http://www.onvif.org/ver10/events/wsdl',
  schema: 'http://www.onvif.org/ver10/schema',
} as const

export function escXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function envelope(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="${NS.device}" xmlns:trt="${NS.media}" xmlns:tptz="${NS.ptz}" xmlns:tev="${NS.events}" xmlns:tt="${NS.schema}">
  <s:Body>${body}</s:Body>
</s:Envelope>`
}

export type FaultCode = 'Sender' | 'Receiver'

/** A SOAP fault. `subcode` carries the ONVIF error (`ter:NotAuthorized`, `ter:ActionNotSupported`). */
export function fault(code: FaultCode, subcode: string, reason: string): string {
  return envelope(`<s:Fault>
  <s:Code><s:Value>s:${code}</s:Value><s:Subcode><s:Value xmlns:ter="http://www.onvif.org/ver10/error">${subcode}</s:Value></s:Subcode></s:Code>
  <s:Reason><s:Text xml:lang="en">${escXml(reason)}</s:Text></s:Reason>
</s:Fault>`)
}

export const notAuthorized = (): string =>
  fault('Sender', 'ter:NotAuthorized', 'Sender not authorized')
export const actionNotSupported = (): string =>
  fault('Sender', 'ter:ActionNotSupported', 'Action not supported')

/** The local name of the first element inside `<Body>`: the requested operation. */
export function operationOf(xml: string): string | null {
  const body = /<(?:[A-Za-z0-9_]+:)?Body[^>]*>\s*<(?:[A-Za-z0-9_]+:)?([A-Za-z0-9_]+)/.exec(xml)
  return body?.[1] ?? null
}

/** The text of the first `<…:name>` element, unescaped; null when absent. */
export function valueOf(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([^<]*)</`).exec(xml)
  return m?.[1] === undefined ? null : m[1].trim()
}

/** An attribute of the first `<…:element …attr="v">`. */
export function attrOf(xml: string, element: string, attr: string): string | null {
  const m = new RegExp(`<(?:[A-Za-z0-9_]+:)?${element}\\b[^>]*\\s${attr}="([^"]*)"`).exec(xml)
  return m?.[1] ?? null
}
