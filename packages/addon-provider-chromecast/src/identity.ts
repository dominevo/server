import * as https from 'node:https'
import type { RawDeviceIdentifiers } from '@dominevo/types'
import { z } from 'zod'
import type { ChromecastDeviceConfig } from './config.js'

const INFO_PORT = 8443
const INFO_PATH = '/setup/eureka_info?params=device_info'
const INFO_TIMEOUT_MS = 3_000
const INFO_MAX_BYTES = 64 * 1024

const ReceiverInfoSchema = z.object({ device_info: z.object({ mac_address: z.string() }) })

/** The MAC a receiver tells about itself; `null` when it answers without one. Throws when it does not answer. */
export type ReadReceiverMac = (host: string) => Promise<string | null>

export function macOfReceiverInfo(text: string): string | null {
  const parsed = ReceiverInfoSchema.safeParse(JSON.parse(text))
  return parsed.success ? parsed.data.device_info.mac_address : null
}

/**
 * One bounded question to the receiver's own information page. Its certificate is self-signed, like
 * the one of its cast port, and a redirect is not followed.
 */
export const readReceiverMac: ReadReceiverMac = (host) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        host,
        port: INFO_PORT,
        path: INFO_PATH,
        agent: false,
        rejectUnauthorized: false,
        // For the whole exchange, connect to last byte.
        signal: AbortSignal.timeout(INFO_TIMEOUT_MS),
      },
      (res) => {
        if (res.statusCode !== 200) {
          req.destroy(new Error(`http status ${res.statusCode ?? 0}`))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > INFO_MAX_BYTES) req.destroy(new Error('the answer is too large'))
          else chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () => {
          try {
            resolve(macOfReceiverInfo(Buffer.concat(chunks).toString('utf8')))
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)))
          }
        })
      },
    )
    req.on('error', reject)
    req.end()
  })

/** What a receiver is, for the hub to tell that another add-on has the same TV (D1059). */
export function receiverIdentity(
  config: Pick<ChromecastDeviceConfig, 'castId' | 'host'>,
  mac: string | null,
): RawDeviceIdentifiers {
  return { mac, vendorUid: { vendor: 'chromecast', id: config.castId }, ip: config.host }
}
