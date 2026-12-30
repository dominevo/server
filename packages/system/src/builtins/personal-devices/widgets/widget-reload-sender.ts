import type { IScopedLogger, PersonalDeviceReloadWidgetsResult } from '@dominevo/types'
import { isCallsOnly } from '../push/push-record-kinds.js'
import type { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelaySendOutcome } from '../push/relay-client.js'

export interface WidgetReloadSenderPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<PushRegistrationStore, 'getResolved'>
  /** The relay's widget push for one credential; absent platforms have no transport. */
  readonly transports: Readonly<
    Partial<Record<string, { send(credential: string): Promise<RelaySendOutcome> }>>
  >
  /** The relay will never send to this phone again (unknown credential, revoked). */
  pushLost(deviceId: number, reason: string): Promise<void>
  /** The relay has no widget token, or APNs declared it dead: clear the flag only. */
  widgetTokenLost(deviceId: number, why: 'gone' | 'no-widget-token'): Promise<void>
}

type Dropped = Extract<PersonalDeviceReloadWidgetsResult, { status: 'dropped' }>['reason']

/**
 * Sends one widget reload push (planning#1443) to one phone. It sends only to a registration that
 * declared `widgetPush`, and a refusal about the widget token clears that flag and nothing else:
 * the alert and call tokens of the same phone keep working. Never throws for an answer of the
 * relay; every push that did not leave is logged with its reason.
 */
export class WidgetReloadSender {
  private oldRelayLogged = false

  constructor(private readonly ports: WidgetReloadSenderPorts) {}

  async send(deviceId: number): Promise<PersonalDeviceReloadWidgetsResult> {
    const row = await this.ports.store.getResolved(deviceId)
    if (row === null) return this.dropped(deviceId, 'no-registration')
    if (row.body.state === 'lost') {
      return this.dropped(deviceId, 'push-lost', row.body.lostReason)
    }
    if (isCallsOnly(row.body)) return this.dropped(deviceId, 'calls-only')
    if (row.body.widgetPush !== true) return this.dropped(deviceId, 'no-widget-push')
    const transport = this.ports.transports[row.body.platform]
    if (transport === undefined) return this.dropped(deviceId, 'no-transport', row.body.platform)
    const outcome = await transport.send(row.sendCredential)
    switch (outcome.kind) {
      case 'sent':
        return { status: 'sent' }
      case 'relay-disabled':
        return this.dropped(deviceId, 'relay-disabled')
      case 'rate-limited':
        return this.dropped(
          deviceId,
          'rate-limited',
          outcome.retryAfter === null ? undefined : `retryAfter ${outcome.retryAfter}`,
        )
      case 'credential-lost':
        await this.ports.pushLost(deviceId, outcome.reason)
        return this.dropped(deviceId, 'push-lost', outcome.reason)
      case 'gone':
        if (outcome.tokenKind === 'widgets') {
          await this.ports.widgetTokenLost(deviceId, 'gone')
          return this.dropped(deviceId, 'widget-token-dead')
        }
        // Another token's death (or an older relay's bare 410) is not this push's to act on.
        return this.dropped(deviceId, 'relay-failed', `gone ${outcome.tokenKind ?? 'untyped'}`)
      case 'no-widget-token':
        await this.ports.widgetTokenLost(deviceId, 'no-widget-token')
        return this.dropped(deviceId, 'no-widget-token')
      case 'calls-only':
        return this.dropped(deviceId, 'calls-only')
      case 'fcm-unavailable':
      case 'fcm-failed':
      case 'no-voip-token':
      case 'no-watch-token':
      case 'invalid-token-kind':
        return this.dropped(deviceId, 'relay-failed', outcome.kind)
      case 'refused':
        return this.dropped(deviceId, 'relay-refused', outcome.reason)
      case 'invalid-payload':
        // A relay that does not know the widgets type answers 400. The flag stays: a later relay
        // may take it. Said once per hub run, not once per push.
        if (!this.oldRelayLogged) {
          this.oldRelayLogged = true
          this.ports.logger.warn('the push relay does not know widget reload pushes yet', {
            tags: { deviceId },
            meta: { problems: outcome.problems.join('; ') },
          })
        }
        return { status: 'dropped', reason: 'relay-rejected-payload' }
      case 'failed':
        return this.dropped(deviceId, 'relay-failed', outcome.reason)
    }
  }

  private dropped(
    deviceId: number,
    reason: Dropped,
    detail?: string,
  ): PersonalDeviceReloadWidgetsResult {
    this.ports.logger.warn(`widget reload push dropped: ${reason}`, {
      tags: { deviceId },
      meta: { reason, ...(detail === undefined || detail === '' ? {} : { detail }) },
    })
    return { status: 'dropped', reason }
  }
}
