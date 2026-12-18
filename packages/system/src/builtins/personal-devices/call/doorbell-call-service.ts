import {
  DOORBELL_CALL_RING_MS,
  type DoorbellCallEntry,
  type DoorbellCallMode,
  type IScopedLogger,
} from '@dominevo/types'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { CanonicalNotification } from '../push/push-payload.js'
import type { CallDropReason, CallSendResult } from './call-push-sender.js'
import type { RingCancelReason, RingRequest } from './call-wire.js'
import { DOORBELL_CALL_ENGLISH, type DoorbellCallTexts } from './doorbell-call-texts.js'
import type { DoorbellCallSettingRead } from './doorbell-call-settings.js'

/**
 * A doorbell press reaching the phones of its list (D1160).
 *
 * One press is ONE call per camera, with one id: every phone ringing for it carries that id, a
 * press while it rings moves its end instead of starting another, and the first answer stops the
 * others. The call is registered before anything is awaited, so two presses a millisecond apart
 * cannot make two. A press while it rings also rings the phones the list gained since, into the
 * same call.
 *
 * A phone leaves the call only when its FIRST ring could not be sent. A later ring that fails
 * (the relay is busy, the network blinked) changes nothing: that phone is still ringing from the
 * ring that did arrive, and its answer must still stop the others.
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
  /** Why a call push to this phone could not leave right now; null when it could. */
  callRefusal(phoneDeviceId: number): Promise<CallDropReason | null>
  /** The ordinary notification path of a phone. */
  notify(phoneDeviceId: number, notification: CanonicalNotification): Promise<PushSendResult>
  /** The notification texts in the hub's language; English when that cannot be read. */
  texts(): Promise<DoorbellCallTexts>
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
  /** The phones this call rang. One whose first ring could not be sent is not in it. */
  readonly phones: Map<number, PhoneRingState>
  /** The phones already told of this call by a notification: a second press does not repeat it. */
  readonly notified: Set<number>
  /** The hub id and the camera name, read once per call; null when the hub id is not known. */
  readonly context: Promise<CallContext | null>
  expiresAtMs: number
  cancelTimer: () => void
  /** The simulated end of a test call; a no-op for a real call. */
  cancelEnd: () => void
  /** A test call (planning#1236): a real press ends it instead of joining it. */
  readonly test: boolean
}

/** How a test call ends before its ring does. */
export interface TestCallEnd {
  readonly kind: 'withdrawn' | 'answered-elsewhere'
  readonly afterMs: number
}

/** One test call: ONE phone, one camera, the ring a press would send. */
export interface TestCallStart {
  readonly phoneDeviceId: number
  readonly cameraId: number
  /** The device the call is logged under: the doorbell the camera belongs to, else the camera. */
  readonly logDeviceId: number
  readonly ringMs: number
  readonly delayMs: number
  readonly end?: TestCallEnd
}

export type TestCallStartResult =
  | { readonly status: 'sent'; readonly callId: string }
  | {
      readonly status: 'scheduled'
      readonly callId: string
      readonly startsAtMs: number
    }
  | {
      readonly status: 'refused'
      readonly reason: 'no-call-token' | 'not-ringable' | 'camera-busy' | 'not-sent'
      readonly detail?: string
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
  /** Test calls waiting out their start delay; the addon stopping cancels them. */
  private readonly pendingStarts = new Set<() => void>()
  private disposed = false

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

  /**
   * The addon is going down: every timer stops, and the phones still ringing are told to stop
   * (best effort: nothing would cancel them later). No missed call is sent, nobody missed one.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    for (const cancelStart of [...this.pendingStarts]) cancelStart()
    this.pendingStarts.clear()
    const open = [...this.byCamera.values()]
    await Promise.all(
      open.map(async (call) => {
        const ringing = this.ringing(call)
        this.end(call)
        this.ports.logger.info('doorbell call ended: the addon is stopping', {
          tags: { deviceId: call.doorbellDeviceId },
          meta: { reason: 'addon-stopping', callId: call.callId, cameraId: call.cameraId, ringing },
        })
        await this.cancel(call, ringing, 'timeout')
      }),
    )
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
    const targets = this.targetsOf(doorbellDeviceId, entries)
    const toCall = [...targets].filter(([, mode]) => wantsCall(mode)).map(([id]) => id)
    const toNotify = [...targets].filter(([, mode]) => wantsNotification(mode)).map(([id]) => id)
    let ringingCall = this.byCamera.get(cameraId)
    // A real press never joins a test call: the test ends (its simulated end must not reach
    // the real call), and the press begins its own call below. The cancel is awaited at the end.
    let testEnded: Promise<void> = Promise.resolve()
    if (ringingCall?.test === true) {
      // A press that reaches nobody is dropped below: it must not end the test it did not replace.
      if (targets.size === 0) {
        this.dropPress(doorbellDeviceId, 'no-phone')
        return
      }
      testEnded = this.endTestForPress(ringingCall, doorbellDeviceId)
      ringingCall = undefined
    }
    if (ringingCall !== undefined) {
      await this.restart(ringingCall, doorbellDeviceId, toCall, toNotify)
      return
    }
    if (targets.size === 0) {
      this.dropPress(doorbellDeviceId, 'no-phone')
      return
    }
    // Registered before the first await: a second press finds this call and moves its end.
    const call =
      toCall.length === 0 ? null : this.begin(doorbellDeviceId, cameraId, toCall, toNotify)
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
      testEnded,
      call === null ? Promise.resolve() : this.ring(call, toCall, []),
      this.notifyPress(doorbellDeviceId, cameraId, toNotify),
    ])
  }

  /** The test call ends; its phone is told to stop ringing. No missed call: nobody missed one. */
  private endTestForPress(call: ActiveCall, doorbellDeviceId: number): Promise<void> {
    const ringing = this.ringing(call)
    this.end(call)
    this.ports.logger.info('doorbell test call ended: a real press took the camera', {
      tags: { deviceId: doorbellDeviceId },
      meta: { callId: call.callId, cameraId: call.cameraId, ringing },
    })
    return this.cancel(call, ringing, 'timeout')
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
    notifiedIds: readonly number[],
    ringMs: number = DOORBELL_CALL_RING_MS,
    callId: string = this.ports.newCallId(),
    test = false,
  ): ActiveCall {
    const call: ActiveCall = {
      callId,
      cameraId,
      doorbellDeviceId,
      phones: new Map(phoneIds.map((id) => [id, 'ringing'])),
      notified: new Set(notifiedIds),
      context: this.contextOf(doorbellDeviceId, cameraId),
      expiresAtMs: this.ports.now() + ringMs,
      cancelTimer: this.ports.schedule(ringMs, () => this.timedOut(callId)),
      cancelEnd: () => undefined,
      test,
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

  /**
   * Ring `first` (phones this call has not reached yet) and `again` (phones already ringing).
   * A first ring that could not be sent takes the phone out of the call; a failed repeat does
   * not, because that phone is still ringing from the ring that did arrive.
   */
  private async ring(
    call: ActiveCall,
    first: readonly number[],
    again: readonly number[],
  ): Promise<void> {
    const context = await call.context
    if (!this.isLive(call)) return
    if (context === null) {
      this.end(call)
      return
    }
    const ring = this.ringOf(call, context, 'ring', call.expiresAtMs)
    await Promise.all([
      ...first.map(async (phoneId) => {
        const failure = await this.sendRing(call, phoneId, ring)
        if (failure !== null) call.phones.delete(phoneId)
      }),
      ...again.map(async (phoneId) => {
        const failure = await this.sendRing(call, phoneId, ring)
        if (failure === null) return
        this.ports.logger.warn(
          'doorbell call: a repeated ring did not leave; the phone stays in the call',
          {
            tags: { deviceId: phoneId },
            meta: { reason: failure, callId: call.callId, cameraId: call.cameraId },
          },
        )
      }),
    ])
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

  /** One call push; `null` when it left, else why it did not. A send that throws is a drop. */
  private async sendRing(
    call: ActiveCall,
    phoneId: number,
    ring: RingRequest,
  ): Promise<string | null> {
    try {
      const result = await this.ports.sendCall(phoneId, ring)
      return result.status === 'sent' ? null : result.reason
    } catch (err: unknown) {
      this.ports.logger.error(
        `doorbell call push dropped: the ${ring.operation} could not be sent`,
        {
          tags: { deviceId: phoneId },
          meta: {
            reason: 'send-failed',
            operation: ring.operation,
            callId: call.callId,
            cameraId: call.cameraId,
            error: errorMessage(err),
          },
        },
      )
      return 'send-failed'
    }
  }

  /**
   * A press while the call rings: the SAME call, with a later end. The list is read again: a
   * phone it gained is rung into this call, and a phone it now notifies is notified once.
   */
  private async restart(
    call: ActiveCall,
    doorbellDeviceId: number,
    toCall: readonly number[],
    toNotify: readonly number[],
  ): Promise<void> {
    call.cancelTimer()
    call.expiresAtMs = this.ports.now() + DOORBELL_CALL_RING_MS
    call.cancelTimer = this.ports.schedule(DOORBELL_CALL_RING_MS, () => this.timedOut(call.callId))
    const again = this.ringing(call)
    const joined = toCall.filter((id) => !call.phones.has(id))
    for (const id of joined) call.phones.set(id, 'ringing')
    const notifyNow = toNotify.filter((id) => !call.notified.has(id))
    for (const id of notifyNow) call.notified.add(id)
    this.ports.logger.info('doorbell pressed again: the ringing call is extended', {
      tags: { deviceId: doorbellDeviceId },
      meta: {
        callId: call.callId,
        cameraId: call.cameraId,
        expiresAtMs: call.expiresAtMs,
        ringing: again,
        joined,
        notify: notifyNow,
      },
    })
    await Promise.all([
      this.ring(call, joined, again),
      this.notifyPress(doorbellDeviceId, call.cameraId, notifyNow),
    ])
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
      const [context, texts] = await Promise.all([call.context, this.texts()])
      await Promise.all(
        missed.map((phoneId) =>
          this.notify(call.doorbellDeviceId, phoneId, 'missed', {
            title: context?.cameraName ?? texts.title,
            body: texts.missedBody,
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

  // ── the test call ───────────────────────────────────────────────────

  /**
   * Ring ONE phone as a doorbell press would (the same ring request, the same timeout as an
   * unanswered call, the same cancel the real path sends), optionally after a delay and with a
   * simulated end. The caller has already proved the phone is the asker's and the camera theirs.
   * Never throws.
   */
  async startTestCall(start: TestCallStart): Promise<TestCallStartResult> {
    const tags = { deviceId: start.phoneDeviceId }
    let refusal: CallDropReason | null
    try {
      refusal = await this.ports.callRefusal(start.phoneDeviceId)
    } catch (err: unknown) {
      this.ports.logger.error('doorbell test call refused: the phone could not be checked', {
        tags,
        meta: { reason: 'check-failed', error: errorMessage(err) },
      })
      return {
        status: 'refused',
        reason: 'not-ringable',
        detail: 'check-failed',
      }
    }
    if (refusal !== null) {
      this.ports.logger.warn(`doorbell test call refused: ${refusal}`, {
        tags,
        meta: { reason: refusal, cameraId: start.cameraId },
      })
      return refusal === 'no-call-token'
        ? { status: 'refused', reason: 'no-call-token' }
        : { status: 'refused', reason: 'not-ringable', detail: refusal }
    }
    const callId = this.ports.newCallId()
    if (this.disposed) return this.refusedDisposed(start)
    if (start.delayMs <= 0) return this.beginTestCall(start, callId)
    const startsAtMs = this.ports.now() + start.delayMs
    const cancel = this.ports.schedule(start.delayMs, async () => {
      this.pendingStarts.delete(cancel)
      const result = await this.beginTestCall(start, callId)
      if (result.status === 'refused') {
        this.ports.logger.warn('doorbell test call dropped after its delay', {
          tags,
          meta: { reason: result.reason, callId, cameraId: start.cameraId },
        })
      }
    })
    this.pendingStarts.add(cancel)
    this.ports.logger.info('doorbell test call scheduled', {
      tags,
      meta: {
        callId,
        cameraId: start.cameraId,
        delayMs: start.delayMs,
        startsAtMs,
      },
    })
    return { status: 'scheduled', callId, startsAtMs }
  }

  private async beginTestCall(start: TestCallStart, callId: string): Promise<TestCallStartResult> {
    const tags = { deviceId: start.phoneDeviceId }
    if (this.disposed) return this.refusedDisposed(start)
    if (this.byCamera.has(start.cameraId)) {
      this.ports.logger.warn('doorbell test call refused: the camera already has a ringing call', {
        tags,
        meta: { reason: 'camera-busy', cameraId: start.cameraId },
      })
      return { status: 'refused', reason: 'camera-busy' }
    }
    const call = this.begin(
      start.logDeviceId,
      start.cameraId,
      [start.phoneDeviceId],
      [],
      start.ringMs,
      callId,
      true,
    )
    const end = start.end
    if (end !== undefined) {
      call.cancelEnd = this.ports.schedule(end.afterMs, () => this.simulatedEnd(call, end.kind))
    }
    this.ports.logger.info('doorbell test call', {
      tags,
      meta: {
        callId,
        cameraId: start.cameraId,
        ringMs: start.ringMs,
        end: end ?? null,
      },
    })
    await this.ring(call, [start.phoneDeviceId], [])
    if (!call.phones.has(start.phoneDeviceId)) return { status: 'refused', reason: 'not-sent' }
    return { status: 'sent', callId }
  }

  private refusedDisposed(start: TestCallStart): TestCallStartResult {
    this.ports.logger.warn('doorbell test call dropped: the addon is stopping', {
      tags: { deviceId: start.phoneDeviceId },
      meta: { reason: 'addon-stopping', cameraId: start.cameraId },
    })
    return { status: 'refused', reason: 'not-sent' }
  }

  /** The call ends before its ring does: withdrawn by the hub, or answered on another phone. */
  private async simulatedEnd(call: ActiveCall, kind: TestCallEnd['kind']): Promise<void> {
    if (!this.isLive(call)) return
    const ringing = this.ringing(call)
    this.end(call)
    this.ports.logger.info('doorbell test call ended early (simulated)', {
      tags: { deviceId: call.doorbellDeviceId },
      meta: { callId: call.callId, cameraId: call.cameraId, kind, ringing },
    })
    await this.cancel(call, ringing, kind === 'withdrawn' ? 'timeout' : 'answered-elsewhere')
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
    // Best effort: a cancel that did not leave is logged, and the ring ends by itself at `exp`.
    await Promise.all(phoneIds.map((phoneId) => this.sendRing(call, phoneId, ring)))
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
    const [name, liveUrl, texts] = await Promise.all([
      this.nameOf(cameraId),
      this.liveUrlOf(cameraId),
      this.texts(),
    ])
    if (liveUrl === null) {
      this.ports.logger.info('doorbell notification goes without the live page: none is offered', {
        tags: { deviceId: doorbellDeviceId },
        meta: { cameraId },
      })
    }
    await Promise.all(
      phoneIds.map((phoneId) =>
        this.notify(doorbellDeviceId, phoneId, 'press', {
          title: name ?? texts.title,
          body: texts.pressBody,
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

  /** The texts are decoration: a ring or a notification never waits on a language. */
  private async texts(): Promise<DoorbellCallTexts> {
    try {
      return await this.ports.texts()
    } catch (err: unknown) {
      this.ports.logger.warn(
        'doorbell notification: the texts could not be read, English is used',
        {
          meta: { error: errorMessage(err) },
        },
      )
      return DOORBELL_CALL_ENGLISH
    }
  }

  private async notify(
    doorbellDeviceId: number,
    phoneId: number,
    what: 'press' | 'missed',
    notification: CanonicalNotification,
  ): Promise<void> {
    let reason: string
    try {
      const result = await this.ports.notify(phoneId, notification)
      if (result.status === 'sent') return
      reason = result.status
    } catch (err: unknown) {
      reason = `send-failed: ${errorMessage(err)}`
    }
    this.ports.logger.warn(`doorbell ${what} notification dropped: ${reason}`, {
      tags: { deviceId: phoneId },
      meta: {
        reason,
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
    call.cancelEnd()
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

/** One per camera: the missed call replaces the press it follows. */
function notificationTag(cameraId: number): string {
  return `doorbell-call:${cameraId}`
}
