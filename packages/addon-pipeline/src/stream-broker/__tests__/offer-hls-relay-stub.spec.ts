/**
 * `offerHlsRelay` answers a typed `not-implemented` refusal until the producer lands
 * (planning#1359 P4): the reply parses with its schema and the refusal is logged with the camera.
 *
 * Disarm: make the stub return `{ status: 'offer', ... }` or drop the tag -> this spec fails.
 */
import {
  HlsRelayOfferReplySchema,
  type IScopedLogger,
  type LogExtras,
  type LogTags,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'

import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

interface Line {
  readonly message: string
  readonly extras: LogExtras | undefined
}

class RecordingLogger implements IScopedLogger {
  readonly lines: Line[] = []
  debug(message: string, extras?: LogExtras): void {
    this.lines.push({ message, extras })
  }
  info(message: string, extras?: LogExtras): void {
    this.lines.push({ message, extras })
  }
  warn(message: string, extras?: LogExtras): void {
    this.lines.push({ message, extras })
  }
  error(message: string, extras?: LogExtras): void {
    this.lines.push({ message, extras })
  }
  child(_scope: string): IScopedLogger {
    return this
  }
  withTags(_tags: LogTags): IScopedLogger {
    return this
  }
}

describe('offerHlsRelay stub', () => {
  it('refuses not-implemented, parses with the reply schema and logs with the deviceId tag', async () => {
    const log = new RecordingLogger()
    const manager = new StreamBrokerManager(log)
    const reply = await manager.offerHlsRelay({ deviceId: 42, profile: 'low', liveIntent: true })
    const parsed = HlsRelayOfferReplySchema.parse(reply)
    expect(parsed.status).toBe('refused')
    if (parsed.status === 'refused') expect(parsed.reason).toBe('not-implemented')
    const refusal = log.lines.find((l) => l.message.includes('hls relay refused'))
    expect(refusal?.extras?.tags).toEqual({ deviceId: 42 })
  })
})
