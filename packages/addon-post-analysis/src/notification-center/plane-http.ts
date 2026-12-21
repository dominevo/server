/**
 * The few HTTP helpers every addon-served plane of the notification centre shares: a header, the
 * verified caller the hub wrote, a JSON answer and the path segments.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CALLER_DEVICE_BINDING_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'

export function headerOf(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value.length === 0 ? null : value
}

/** The verified user the hub wrote, and the device the credential is bound to, if any. */
export function callerOfRequest(req: IncomingMessage): {
  readonly userId: string
  readonly deviceId?: number
} | null {
  const raw = headerOf(req, CALLER_USER_ID_HEADER)
  if (raw === null) return null
  let userId: string
  try {
    userId = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (userId === '') return null
  const binding = Number(headerOf(req, CALLER_DEVICE_BINDING_HEADER))
  return Number.isInteger(binding) && headerOf(req, CALLER_DEVICE_BINDING_HEADER) !== null
    ? { userId, deviceId: binding }
    : { userId }
}

export function answerJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

export function segmentsOf(url: string | undefined): readonly string[] {
  const [path = ''] = (url ?? '').split('?')
  return path
    .split('/')
    .filter((part) => part.length > 0)
    .map((part) => decodeURIComponent(part))
}
