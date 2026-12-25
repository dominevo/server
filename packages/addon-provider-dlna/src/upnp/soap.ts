import { httpExchange } from '../net/http.js'
import { childOf, childText, escapeXml, parseXml, type XmlElement } from '../net/xml.js'

/** A service of the renderer: its exact type and where it takes commands. */
export interface UpnpService {
  readonly type: string
  readonly controlUrl: URL
  readonly scpdUrl: URL | null
}

/** The renderer understood the command and said no. Its own words are not kept: they are untrusted. */
export class UpnpError extends Error {
  constructor(
    readonly action: string,
    readonly code: number | null,
  ) {
    super(`the renderer refused ${action}${code === null ? '' : ` (${code})`}`)
    this.name = 'UpnpError'
  }
}

/** The renderer answered something that is not an answer to the command. */
export class UpnpAnswerError extends Error {
  constructor(action: string, detail: string) {
    super(`unusable answer to ${action}: ${detail}`)
    this.name = 'UpnpAnswerError'
  }
}

export const SOAP_TIMEOUT_MS = 5_000
/** Long enough for a long list of accepted formats. */
const SOAP_MAX_BYTES = 512 * 1024

export type SoapArguments = readonly (readonly [name: string, value: string])[]

function envelope(service: UpnpService, action: string, args: SoapArguments): string {
  const body = args.map(([name, value]) => `<${name}>${escapeXml(value)}</${name}>`).join('')
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${escapeXml(service.type)}">${body}</u:${action}></s:Body></s:Envelope>`
}

function faultCode(fault: XmlElement): number | null {
  const code = childText(childOf(childOf(fault, 'detail'), 'UPnPError'), 'errorCode')
  return /^\d{1,5}$/.test(code) ? Number(code) : null
}

/** Send one command; the named values of the answer. */
export async function callAction(
  service: UpnpService,
  action: string,
  args: SoapArguments = [],
  timeoutMs: number = SOAP_TIMEOUT_MS,
): Promise<ReadonlyMap<string, string>> {
  const answer = await httpExchange({
    url: service.controlUrl,
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPACTION: `"${service.type}#${action}"`,
    },
    body: envelope(service, action, args),
    timeoutMs,
    maxBytes: SOAP_MAX_BYTES,
  })
  let body: XmlElement | undefined
  try {
    body = childOf(parseXml(answer.text), 'Body')
  } catch {
    throw new UpnpAnswerError(action, `status ${answer.status}, not readable`)
  }
  const fault = childOf(body, 'Fault')
  if (fault !== undefined) throw new UpnpError(action, faultCode(fault))
  const result = childOf(body, `${action}Response`)
  if (answer.status !== 200 || result === undefined)
    throw new UpnpAnswerError(action, `status ${answer.status}`)
  return new Map(result.children.map((c) => [c.name, c.text]))
}
