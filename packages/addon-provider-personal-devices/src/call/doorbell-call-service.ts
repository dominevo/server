import {
  DOORBELL_CALL_RING_MS,
  type DoorbellCallEntry,
  type DoorbellCallMode,
  type IScopedLogger,
} from '@dominevo/types'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { CanonicalNotification } from '../push/push-payload.js'
import type { CallSendResult } from './call-push-sender.js'
import type { RingCancelReason, RingRequest } from './call-wire.js'
import type { DoorbellCallSettingRead } from './doorbell-call-settings.js'

/**
 * A doorbell press reaching the phones of its list (D1160).
 *
 * One press is ONE call per camera, with one id: every phone ringing for it carries that id, a
 * press while it rings moves its end instead of starting another, and the first answer stops the
 * others. The call is registered before anything is awaited, so two presses a millisecond apart
 * cannot make two.
 *
 * Whether a phone is called, notified or both is decided HERE, per entry: a call push forces a
 * system call on the phone, which therefore cannot downgrade one.
 *
 * The press is a one-shot event (D49): the list and the phones are read from memory. Calls live
 * in memory only: a ring is thirty seconds long, and a restarted addon has nothing to resume.
 */

/** A personal device, as far as ringing it needs. */
export interface CallPhone {
  readonly deviceId: number
  readonly userId: string
  readonly name: string
}

export interface DoorbellCallPorts {
  readonly logger: IScopedLogger
  /** The call list of the device that was pressed, from memory. */
  setting(doorbellDeviceId: number): DoorbellCallSettingRead
  /** Every live personal device, from memory. */
  phones(): readonly CallPhone[]
  /** The hub's id at the relay: which saved server is calling. */
  hubId(): Promise<string>
  cameraName(cameraId: number): Promise<string | null>
  /** The https live page of the camera, when something can make one. */
  liveUrl(cameraId: number): Promise<string | null>
  sendCall(phoneDeviceId: number, ring: RingRequest): Promise<CallSendResult>
  /** The ordinary notification path of a phone. */
  notify(phoneDeviceId: number, notification: CanonicalNotification): Promise<PushSendResult>
  /** Run `run` after `ms`; the answer cancels it. `run` never rejects. */
  schedule(ms: number, run: () => Promise<void>): () => void
  now(): number
  newCallId(): string
}

type PhoneRingState = 'ringing' | 'declined'

interface CallContext {
  readonly hubId: string
  readonly cameraName: string | null
}

interface ActiveCall {
  readonly callId: string
  readonly cameraId: number
  readonly doorbellDeviceId: number
  /** The phones this call rang. One that could not be rung is not in it. */
  readonly phones: Map<number, PhoneRingState>
  /** The hub id and the camera name, read once per call; null when the hub id is not known. */
  readonly context: Promise<CallContext | null>
  expiresAtMs: number
  cancelTimer: () => void
}

/** What the app's answer or decline did. `known: false` = the call is over, or not this phone's. */
export interface CallReplyResult {
  readonly known: boolean
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function wantsCall(mode: DoorbellCallMode): boolean {
  return mode !== 'notification'
}

function wantsNotification(mode: DoorbellCallMode): boolean {
  return mode !== 'call'
}

/** Two entries reaching one phone: it gets everything either asked for. */
function mergeModes(a: DoorbellCallMode | undefined, b: DoorbellCallMode): DoorbellCallMode {
  if (a === undefined || a === b) return b
  return 'both'
}

export class DoorbellCallService {
  private readonly byCamera = new Map<number, ActiveCall>()
  private readonly cameraOfCall = new Map<string, number>()

  constructor(private readonly ports: DoorbellCallPorts) {}

  /** A doorbell was pressed. Never throws: the event bus has nobody to tell. */
  async onPressed(doorbellDeviceId: number): Promise<void> {
    try {
      await this.pressed(doorbellDeviceId)
    } catch (err: unknown) {
      this.ports.logger.error('doorbell call failed', {
        tags: { deviceId: doorbellDeviceId },
        meta: { error: errorMessage(err) },
      })
    }
  }

  /** The app answered on this phone: the other phones stop ringing. */
  async answer(phoneDeviceId: number, callId: string): Promise<CallReplyResult> {
    const call = this.callOf(phoneDeviceId, callId, 'answer')
    if (call === null) return { known: false }
    this.end(call)
    const others = this.ringing(call).filter((id) => id !== phoneDeviceId)
    this.ports.logger.info('doorbell call answered', {
      tags: { deviceId: call.doorbellDeviceId },
      meta: {
        callId,
        cameraId: call.cameraId,
        answeredBy: phoneDeviceId,
        cancelled: others,
      },
    })
    await this.cancel(call, others, 'answered-elsewhere')
    return { known: true }
  }

  /** The app declined on this phone: the others keep ringing; the call ends when none is left. */
  async decline(phoneDeviceId: number, callId: string): Promise<CallReplyResult> {
    const call = this.callOf(phoneDeviceId, callId, 'decline')
    if (call === null) return { known: false }
    call.phones.set(phoneDeviceId, 'declined')
    const left = this.ringing(call)
    if (left.length === 0) this.end(call)
    this.ports.logger.info('doorbell call declined', {
      tags: { deviceId: call.doorbellDeviceId },
      meta: {
        callId,
        cameraId: call.cameraId,
        declinedBy: phoneDeviceId,
        stillRinging: left,
        ended: left.length === 0,
      },
    })
    return { known: true }
  }

  /** Stop every timer; the addon is going down. */
  dispose(): void {
    for (const call of [...this.byCamera.values()]) this.end(call)
  }

  // ── the press ───────────────────────────────────────────────────────

  private async pressed(doorbellDeviceId: number): Promise<void> {
    const read = this.ports.setting(doorbellDeviceId)
    if (read.kind === 'unknown') {
      this.dropPress(doorbellDeviceId, 'list-not-loaded')
      return
    }
    if (read.kind === 'none' || read.setting.entries.length === 0) {
      this.dropPress(doorbellDeviceId, 'empty-list')
      return
    }
    const { cameraId, entries } = read.setting
    const ringingCall = this.byCamera.get(cameraId)
    if (ringingCall !== undefined) {
      await this.restart(ringingCall, doorbellDeviceId)
      return
    }
    const targets = this.targetsOf(doorbellDeviceId, entries)
    if (targets.size === 0) {
      this.dropPress(doorbellDeviceId, 'no-phone')
      return
    }
    const toCall = [...targets].filter(([, mode]) => wantsCall(mode)).map(([id]) => id)
    const toNotify = [...targets].filter(([, mode]) => wantsNotification(mode)).map(([id]) => id)
    // Registered before the first await: a second press finds this call and moves its end.
    const call = toCall.length === 0 ? null : this.begin(doorbellDeviceId, cameraId, toCall)
    this.ports.logger.info('doorbell pressed', {
      tags: { deviceId: doorbellDeviceId },
      meta: {
        cameraId,
        callId: call?.callId ?? null,
        call: toCall,
        notify: toNotify,
      },
    })
    await Promise.all([
      call === null ? Promise.resolve() : this.ring(call),
      this.notifyPress(doorbellDeviceId, cameraId, toNotify),
    ])
  }

  /** The phones the list reaches, each with what it gets. */
  private targetsOf(
    doorbellDeviceId: number,
    entries: readonly DoorbellCallEntry[],
  ): Map<number, DoorbellCallMode> {
    const phones = this.ports.phones()
    const targets = new Map<number, DoorbellCallMode>()
    for (const entry of entries) {
      const reached = phones.filter((phone) =>
        entry.recipient.startsWith('user:')
          ? `user:${phone.userId}` === entry.recipient
          : `device:${phone.deviceId}` === entry.recipient,
      )
      if (reached.length === 0) {
        this.ports.logger.warn('doorbell call entry dropped: it reaches no phone', {
          tags: { deviceId: doorbellDeviceId },
          meta: {
            reason: 'no-phone',
            recipient: entry.recipient,
            mode: entry.mode,
          },
        })
      }
      for (const phone of reached) {
        targets.set(phone.deviceId, mergeModes(targets.get(phone.deviceId), entry.mode))
      }
    }
    return targets
  }

  private begin(
    doorbellDeviceId: number,
    cameraId: number,
    phoneIds: readonly number[],
  ): ActiveCall {
    const callId = this.ports.newCallId()
    const call: ActiveCall = {
      callId,
      cameraId,
      doorbellDeviceId,
      phones: new Map(phoneIds.map((id) => [id, 'ringing'])),
      context: this.contextOf(doorbellDeviceId, cameraId),
      expiresAtMs: this.ports.now() + DOORBELL_CALL_RING_MS,
      cancelTimer: this.ports.schedule(DOORBELL_CALL_RING_MS, () => this.timedOut(callId)),
    }
    this.byCamera.set(cameraId, call)
    this.cameraOfCall.set(callId, cameraId)
    return call
  }

  private async contextOf(doorbellDeviceId: number, cameraId: number): Promise<CallContext | null> {
    let hubId: string
    try {
      hubId = await this.ports.hubId()
    } catch (err: unknown) {
      this.ports.logger.error('doorbell call dropped: the hub id is not known', {
        tags: { deviceId: doorbellDeviceId },
        meta: {
          reason: 'hub-id-unavailable',
          cameraId,
          error: errorMessage(err),
        },
      })
      return null
    }
    return { hubId, cameraName: await this.nameOf(cameraId) }
  }

  /** The name is decoration: a ring without it still rings. */
  private async nameOf(cameraId: number): Promise<string | null> {
    try {
      return await this.ports.cameraName(cameraId)
    } catch (err: unknown) {
      this.ports.logger.warn('doorbell call: the camera name could not be read', {
        tags: { deviceId: cameraId },
        meta: { error: errorMessage(err) },
      })
      return null
    }
  }

  /** Ring every phone still ringing; a phone that could not be rung leaves the call. */
  private async ring(call: ActiveCall): Promise<void> {
    const context = await call.context
    if (!this.isLive(call)) return
    if (context === null) {
      this.end(call)
      return
    }
    const expiresAtMs = call.expiresAtMs
    await Promise.all(
      this.ringing(call).map(async (phoneId) => {
        const result = await this.ports.sendCall(
          phoneId,
          this.ringOf(call, context, 'ring', expiresAtMs),
        )
        if (result.status === 'dropped') call.phones.delete(phoneId)
      }),
    )
    if (this.isLive(call) && call.phones.size === 0) {
      this.end(call)
      this.ports.logger.warn('doorbell call ended: no phone could be rung', {
        tags: { deviceId: call.doorbellDeviceId },
        meta: {
          reason: 'nobody-rung',
          callId: call.callId,
          cameraId: call.cameraId,
        },
      })
    }
  }

  /** A press while the call rings: the SAME call, with a later end. */
  private async restart(call: ActiveCall, doorbellDeviceId: number): Promise<void> {
    call.cancelTimer()
    call.expiresAtMs = this.ports.now() + DOORBELL_CALL_RING_MS
    call.cancelTimer = this.ports.schedule(DOORBELL_CALL_RING_MS, () => this.timedOut(call.callId))
    this.ports.logger.info('doorbell pressed again: the ringing call is extended', {
      tags: { deviceId: doorbellDeviceId },
      meta: {
        callId: call.callId,
        cameraId: call.cameraId,
        expiresAtMs: call.expiresAtMs,
        ringing: this.ringing(call),
      },
    })
    await this.ring(call)
  }

  private async timedOut(callId: string): Promise<void> {
    const cameraId = this.cameraOfCall.get(callId)
    const call = cameraId === undefined ? undefined : this.byCamera.get(cameraId)
    if (call === undefined || call.callId !== callId) return
    const missed = this.ringing(call)
    this.end(call)
    this.ports.logger.info('doorbell call missed: nobody answered', {
      tags: { deviceId: call.doorbellDeviceId },
      meta: { callId, cameraId: call.cameraId, missed },
    })
    try {
      await this.cancel(call, missed, 'timeout')
      const context = await call.context
      await Promise.all(
        missed.map((phoneId) =>
          this.notify(call.doorbellDeviceId, phoneId, 'missed', {
            title: context?.cameraName ?? DOORBELL_TITLE,
            body: MISSED_BODY,
            format: 'text',
            priority: 4,
            deviceId: call.cameraId,
            tag: notificationTag(call.cameraId),
          }),
        ),
      )
    } catch (err: unknown) {
      this.ports.logger.error('doorbell call: the missed call could not be told', {
        tags: { deviceId: call.doorbellDeviceId },
        meta: { callId, error: errorMessage(err) },
      })
    }
  }

  // ── pushes ──────────────────────────────────────────────────────────

  private async cancel(
    call: ActiveCall,
    phoneIds: readonly number[],
    reason: RingCancelReason,
  ): Promise<void> {
    if (phoneIds.length === 0) return
    const context = await call.context
    if (context === null) return
    const ring = this.ringOf(call, context, 'cancel', call.expiresAtMs, reason)
    await Promise.all(phoneIds.map((phoneId) => this.ports.sendCall(phoneId, ring)))
  }

  private ringOf(
    call: ActiveCall,
    context: CallContext,
    operation: RingRequest['operation'],
    expiresAtMs: number,
    cancelReason?: RingCancelReason,
  ): RingRequest {
    return {
      operation,
      callId: call.callId,
      cameraId: call.cameraId,
      hubId: context.hubId,
      expiresAtMs,
      ...(context.cameraName === null ? {} : { displayName: context.cameraName }),
      ...(cancelReason === undefined ? {} : { cancelReason }),
    }
  }

  /** The notification of a press, for the phones whose entry asks for one. */
  private async notifyPress(
    doorbellDeviceId: number,
    cameraId: number,
    phoneIds: readonly number[],
  ): Promise<void> {
    if (phoneIds.length === 0) return
    const [name, liveUrl] = await Promise.all([this.nameOf(cameraId), this.liveUrlOf(cameraId)])
    if (liveUrl === null) {
      this.ports.logger.info('doorbell notification goes without the live page: none is offered', {
        tags: { deviceId: doorbellDeviceId },
        meta: { cameraId },
      })
    }
    await Promise.all(
      phoneIds.map((phoneId) =>
        this.notify(doorbellDeviceId, phoneId, 'press', {
          title: name ?? DOORBELL_TITLE,
          body: PRESS_BODY,
          format: 'text',
          priority: 5,
          deviceId: cameraId,
          tag: notificationTag(cameraId),
          ...(liveUrl === null ? {} : { attachments: [{ mediaType: 'live', url: liveUrl }] }),
        }),
      ),
    )
  }

  private async liveUrlOf(cameraId: number): Promise<string | null> {
    try {
      return await this.ports.liveUrl(cameraId)
    } catch (err: unknown) {
      this.ports.logger.warn('doorbell notification: the live page could not be made', {
        tags: { deviceId: cameraId },
        meta: { error: errorMessage(err) },
      })
      return null
    }
  }

  private async notify(
    doorbellDeviceId: number,
    phoneId: number,
    what: 'press' | 'missed',
    notification: CanonicalNotification,
  ): Promise<void> {
    const result = await this.ports.notify(phoneId, notification)
    if (result.status === 'sent') return
    this.ports.logger.warn(`doorbell ${what} notification dropped: ${result.status}`, {
      tags: { deviceId: phoneId },
      meta: {
        reason: result.status,
        doorbellDeviceId,
        cameraId: notification.deviceId,
      },
    })
  }

  // ── state ───────────────────────────────────────────────────────────

  private callOf(phoneDeviceId: number, callId: string, what: string): ActiveCall | null {
    const cameraId = this.cameraOfCall.get(callId)
    const call = cameraId === undefined ? undefined : this.byCamera.get(cameraId)
    if (call === undefined || !call.phones.has(phoneDeviceId)) {
      this.ports.logger.info(
        `doorbell call ${what} ignored: the call is over, or not this phone's`,
        {
          tags: { deviceId: phoneDeviceId },
          meta: {
            callId,
            reason: call === undefined ? 'call-over' : 'not-rung',
          },
        },
      )
      return null
    }
    return call
  }

  private ringing(call: ActiveCall): number[] {
    return [...call.phones].filter(([, state]) => state === 'ringing').map(([id]) => id)
  }

  private isLive(call: ActiveCall): boolean {
    return this.byCamera.get(call.cameraId) === call
  }

  private end(call: ActiveCall): void {
    call.cancelTimer()
    if (this.isLive(call)) this.byCamera.delete(call.cameraId)
    this.cameraOfCall.delete(call.callId)
  }

  private dropPress(doorbellDeviceId: number, reason: string): void {
    this.ports.logger.info(`doorbell press reaches nobody: ${reason}`, {
      tags: { deviceId: doorbellDeviceId },
      meta: { reason },
    })
  }
}

/** Shown when the camera has no name to show. */
const DOORBELL_TITLE = 'Doorbell'
const PRESS_BODY = 'Someone is at the door'
const MISSED_BODY = 'Missed call from the doorbell'

/** One per camera: the missed call replaces the press it follows. */
function notificationTag(cameraId: number): string {
  return `doorbell-call:${cameraId}`
}
