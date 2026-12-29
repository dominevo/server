/** The event leaves of a recipe, armed: each one wakes the automation in its own way. */
import { EventCategory } from '../../enums/event-category.js'
import type { SystemEvent } from '../../interfaces/event-bus.js'
import type { TimeSpec, WeekdayKey } from '../../time/time-spec.js'
import { evaluateAudioTrigger } from '../audio-trigger.js'
import { DetectionTriggerFilter } from '../detection-trigger.js'
import { FaultRaisedWatch, readFault } from '../device-fault.js'
import { DeviceFiredWatch } from '../fired-trigger.js'
import {
  type BecomesEffect,
  type BecomesRead,
  type BecomesSpec,
  BecomesWatch,
  describeHold,
  holdOf,
} from '../hold.js'
import { awaitLockPrincipal, lockPrincipalPasses, lockPrincipalVarsOf } from '../lock-principal.js'
import { evaluateStationaryTrigger } from '../stationary-trigger.js'
import { triggerLeafVariables } from '../trigger-variables.js'
import type { AutomationEventLeaf } from '../when.js'
import { cronMatches, msToNextMinute } from './cron.js'
import { MAX_TIMER_MS } from './device-commands.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'
import type { HubReads } from './hub-reads.js'
import {
  LINK_BRAKE_MAX_STARTS,
  LINK_BRAKE_WINDOW_MS,
  LinkBrake,
  type LinkBraking,
  type LinkOrigin,
  type LinkPauses,
} from './link-brake.js'

/** How often what was read is read again: the backstop for a dropped event (D8). */
export const RECONCILE_MS = 15_000

/** What started a run: its kind, the leaf and what the trigger provides. It is the run's first bag. */
export type TriggerOccurrence = Readonly<Record<string, unknown>>

export interface TriggerParts {
  readonly host: AutomationHost
  readonly reads: HubReads
  /** Every trigger lands here; `accepted: false` = the trigger itself was not satisfied, only traced. */
  readonly run: (trigger: TriggerOccurrence, reason?: string, accepted?: boolean) => Promise<void>
  /** Trace a trigger that is not a run and will not become one. */
  readonly recordSkip: (trigger: TriggerOccurrence, reason: string, accepted: boolean) => void
  /** A pause that ends with the automation: after the stop it never resolves. */
  readonly sleep: (ms: number) => Promise<void>
  /** How a link from this leaf is braked when it swings; null: it is no such link (`link-brake.ts`). */
  readonly linkBrakingOf: (leaf: AutomationEventLeaf) => LinkBraking | null
  readonly linkPauses: LinkPauses
  /** What stops this trigger when the automation stops. */
  readonly onStop: (dispose: () => void) => void
}

type LeafOf<K extends AutomationEventLeaf['kind']> = Extract<AutomationEventLeaf, { kind: K }>

/** Exactly the variables the editor offers for this kind, and nothing else the trigger carries. */
function offeredVars(kind: string, vars: object): Record<string, unknown> {
  return Object.fromEntries(
    triggerLeafVariables(kind).map(({ name }) => [name, Reflect.get(vars, name)]),
  )
}

/** A trigger variable keeps primitives only. */
function toTraceScalar(value: unknown): string | number | boolean | null {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null
}

export function armTrigger(leaf: AutomationEventLeaf, path: string, parts: TriggerParts): void {
  switch (leaf.kind) {
    case 'schedule':
      return leaf.at === undefined
        ? armCron(leaf.cron ?? '', path, parts)
        : armTimeSpec(leaf.at, leaf.days, path, parts)
    case 'interval':
      return armInterval(leaf, path, parts)
    case 'device-event':
      return armDeviceEvent(leaf, path, parts)
    case 'device-fired':
      return armDeviceFired(leaf, path, parts)
    case 'device-fault-raised':
      return armFaultRaised(leaf, path, parts)
    case 'device-becomes':
      return armBecomes(leaf, path, parts)
    case 'detection':
      return armDetection(leaf, path, parts)
    case 'stationary':
      return armStationary(leaf, path, parts)
    case 'audio':
      return armAudio(leaf, path, parts)
    case 'manual':
      // a run by hand reaches every automation the same way (`core-blocks.runNow`), whatever its tree
      return
  }
}

/** Armed to the next minute boundary and re-armed from the wall clock, so it cannot drift. */
function armCron(cron: string, path: string, { host: { clock }, run, onStop }: TriggerParts): void {
  let timer = arm()
  function arm() {
    return clock.setTimeout(() => {
      if (cronMatches(cron, new Date(clock.now()))) {
        void run({ kind: 'schedule', leaf: path, at: clock.now() })
      }
      timer = arm()
    }, msToNextMinute(clock.now()))
  }
  onStop(() => clock.clearTimeout(timer))
}

/** Armed to the NEXT occurrence, read again from the site every cycle: a DST change or a moved site is picked up. */
function armTimeSpec(
  spec: TimeSpec,
  days: readonly WeekdayKey[] | undefined,
  path: string,
  { host: { clock }, reads, run, onStop }: TriggerParts,
): void {
  let timer: ReturnType<typeof clock.setTimeout> | undefined
  let disposed = false
  const arm = async (): Promise<void> => {
    const next = await reads.nextScheduleMoment(spec, days, path)
    if (disposed || next === null) return
    timer = clock.setTimeout(
      () => {
        if (next > clock.now()) {
          void arm()
          return
        }
        void run({ kind: 'schedule', leaf: path, at: clock.now() })
        void arm()
      },
      Math.min(Math.max(next - clock.now(), 0), MAX_TIMER_MS),
    )
  }
  void arm()
  onStop(() => {
    disposed = true
    if (timer !== undefined) clock.clearTimeout(timer)
  })
}

/** The first run is jittered, so automations started together do not all fire on the same second. */
function armInterval(
  leaf: LeafOf<'interval'>,
  path: string,
  { host: { clock }, run, onStop }: TriggerParts,
): void {
  const everyMs = leaf.minutes * 60_000
  const fire = (): void => void run({ kind: 'interval', leaf: path, at: clock.now() })
  let interval: ReturnType<typeof clock.setInterval> | undefined
  const first = clock.setTimeout(
    () => {
      fire()
      interval = clock.setInterval(fire, everyMs)
    },
    Math.floor(Math.random() * Math.min(everyMs, 30_000)) + 1,
  )
  onStop(() => {
    clock.clearTimeout(first)
    if (interval !== undefined) clock.clearInterval(interval)
  })
}

/** The device an event is about, by the rule the bus filters on: `source.deviceId`, or the source itself. */
function deviceOfEvent({ source }: SystemEvent): number | undefined {
  const id = source.deviceId ?? (source.type === 'device' ? Number(source.id) : undefined)
  return Number.isFinite(id) ? id : undefined
}

function armDeviceEvent(
  leaf: LeafOf<'device-event'>,
  path: string,
  { host, run, onStop }: TriggerParts,
): void {
  const { category, deviceId } = leaf
  onStop(
    host.eventBus.subscribe(
      { category, ...(deviceId === undefined ? {} : { deviceId }) },
      (event) => {
        void run({
          kind: 'device-event',
          leaf: path,
          at: host.clock.now(),
          deviceId: deviceOfEvent(event),
          category,
        })
      },
    ),
  )
}

/**
 * The bus event is the normal door; the reconcile reads the device's event-emitter slice, so a fire
 * whose event was dropped is still seen while it is the LATEST one (D8, D1045). The first good read
 * only seeds: what fired before the start is not a trigger.
 */
function armDeviceFired(leaf: LeafOf<'device-fired'>, path: string, parts: TriggerParts): void {
  const { host, reads, run, onStop } = parts
  const log: AutomationLog = host.logger
  const { deviceId } = leaf
  const watch = new DeviceFiredWatch(leaf)
  // the reconcile answers the same "nothing new" every tick: said once per reason
  let lastQuiet = ''
  const land = (
    decision: ReturnType<DeviceFiredWatch['onEvent']>,
    door: 'event' | 'reconcile',
  ): void => {
    if (decision.kind === 'ignore') {
      if (door === 'reconcile' && decision.why === lastQuiet) return
      if (door === 'reconcile') lastQuiet = decision.why
      log.debug(`device-fired trigger did not run — ${decision.why}`, {
        tags: { deviceId },
        leaf: path,
        door,
      })
      return
    }
    if (decision.kind === 'reject') {
      log.debug('device-fired trigger rejected a fire', {
        tags: { deviceId: decision.vars.deviceId },
        reason: decision.reason,
      })
    }
    void run(
      {
        kind: 'device-fired',
        leaf: path,
        at: host.clock.now(),
        ...offeredVars('device-fired', decision.vars),
        ...decision.data,
      },
      decision.reason,
      decision.kind === 'fire',
    )
  }
  onStop(
    host.eventBus.subscribe(
      { category: EventCategory.EventEmitted, deviceId },
      (event: SystemEvent) => land(watch.onEvent(event.data), 'event'),
    ),
  )
  const check = async (): Promise<void> => {
    const read = await reads.capSlice(deviceId, 'event-emitter')
    if (!read.ok) return // a failed read changes nothing: the next good one still seeds (D49)
    land(watch.onStatus(read.slice), 'reconcile')
  }
  checkNowAndEvery(check, parts)
}

/**
 * Reads the device's WHOLE fault list (the principal code when it publishes no list). It fires ONCE
 * when a wanted fault appears; the first good read only seeds, and a read that failed or is not
 * known changes nothing (D49).
 */
function armFaultRaised(
  leaf: LeafOf<'device-fault-raised'>,
  path: string,
  parts: TriggerParts,
): void {
  const { host, reads, run, onStop } = parts
  const log: AutomationLog = host.logger
  const { deviceId } = leaf
  const watch = new FaultRaisedWatch(leaf.codes)
  const check = async (): Promise<void> => {
    const read = await reads.capSlice(deviceId, 'error')
    if (!read.ok) return
    const { slice } = read
    const field = (name: string): unknown =>
      slice !== null && typeof slice === 'object' ? Reflect.get(slice, name) : undefined
    const raised = watch.observe(readFault(field('active'), field('code'), field('faults')))
    if (raised === undefined) return
    log.info(`device fault raised — ${raised.code === '' ? 'a fault' : `fault ${raised.code}`}`, {
      tags: { deviceId },
      leaf: path,
    })
    void run(
      {
        kind: 'device-fault-raised',
        leaf: path,
        at: host.clock.now(),
        deviceId,
        faultCode: raised.code,
      },
      `fault ${raised.code === '' ? 'raised' : `${raised.code} raised`}`,
    )
  }
  onStop(
    host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged, deviceId }, () => {
      void check()
    }),
  )
  checkNowAndEvery(check, parts)
}

function becomesSpecOf(leaf: LeafOf<'device-becomes'>): BecomesSpec {
  const hold = holdOf(leaf)
  return {
    ...(leaf.becomes === undefined ? {} : { becomes: leaf.becomes }),
    ...(leaf.operator === undefined ? {} : { operator: leaf.operator, value: leaf.value }),
    ...(hold === undefined ? {} : { hold }),
  }
}

/**
 * The state is the authority, the event only WAKES the evaluation, so a dropped event delays and
 * never loses. It fires on a TRANSITION, never on a re-report; a hold is a timer armed when the
 * transition happens and fired ONCE per episode.
 */
function armBecomes(leaf: LeafOf<'device-becomes'>, path: string, parts: TriggerParts): void {
  const { host, reads, run, recordSkip, onStop } = parts
  const { clock } = host
  const log: AutomationLog = host.logger
  const { deviceId } = leaf
  const about = { tags: { deviceId }, leaf: path }
  /**
   * A two-state field that holds `null` is one whose state is not known (a switch that has not
   * reported yet): the same as not read, so "on, not known, on" is not a change (D49).
   */
  const read = async (): Promise<BecomesRead> => {
    const answer = await reads.field(deviceId, leaf.cap, leaf.fieldPath)
    const unknown = answer.ok && answer.value === null && typeof leaf.becomes === 'boolean'
    return unknown ? { ok: false } : answer
  }

  const braking = parts.linkBrakingOf(leaf)
  const { linkPauses } = parts
  const origin: LinkOrigin = {
    deviceId,
    cap: leaf.cap,
    fieldPath: leaf.fieldPath,
    becomes: leaf.becomes === true,
    does: braking?.does ?? '',
  }
  const brake =
    braking === null
      ? null
      : new LinkBrake({
          clock,
          pauseMs: braking.pauseMs,
          retryMs: RECONCILE_MS,
          onPause: (until) => {
            if (braking.follows) linkPauses.began(origin, until)
          },
          onOver: () => {
            if (braking.follows) linkPauses.ended(origin)
          },
          inState: async () => {
            if (!braking.follows) return false
            const answer = await read()
            return answer.ok ? answer.value === leaf.becomes : null
          },
          follow: () => {
            log.info(
              'the pause of the link is over: it follows the state its origin has now',
              about,
            )
            void run(
              {
                kind: 'device-becomes',
                leaf: path,
                at: clock.now(),
                deviceId,
                cap: leaf.cap,
                field: leaf.fieldPath,
                to: toTraceScalar(leaf.becomes),
              },
              'the pause of the link is over: it follows the state its origin has now',
            )
          },
        })
  if (brake !== null) {
    onStop(() => brake.dispose())
    if (braking?.follows === true) linkPauses.add(origin, brake)
  }

  /** Whether this change may start the link. One that swings is held back, and says so. */
  const letThrough = (occurrence: TriggerOccurrence): boolean => {
    const answer = brake?.start() ?? 'go'
    if (answer === 'go') return true
    const why =
      `paused for ${(braking?.pauseMs ?? 0) / 1000} s: it started more than ${LINK_BRAKE_MAX_STARTS} times ` +
      `in ${LINK_BRAKE_WINDOW_MS / 1000} s, as when two devices keep switching each other`
    if (answer === 'braked') log.warn(`the link is ${why}`, about)
    recordSkip(occurrence, why, true)
    return false
  }

  const land = (effect: BecomesEffect): void => {
    const occurrence = {
      kind: 'device-becomes',
      leaf: path,
      at: clock.now(),
      deviceId,
      cap: leaf.cap,
      field: leaf.fieldPath,
      to: toTraceScalar(effect.value),
      ...(effect.kind === 'fire' ? { from: toTraceScalar(effect.from) } : {}),
      ...(effect.hold === undefined ? {} : { hold: effect.hold }),
    }
    if (effect.kind === 'hold') {
      log.debug(describeHold(effect.hold), about)
      recordSkip(occurrence, describeHold(effect.hold), effect.hold.phase === 'pending')
      return
    }
    if (!letThrough(occurrence)) return
    if (effect.hold !== undefined) log.info(describeHold(effect.hold), about)
    if (leaf.principal === undefined) {
      void run(occurrence, effect.hold === undefined ? 'fired' : describeHold(effect.hold))
      return
    }
    runIfOperatedBy(leaf.principal, occurrence).catch((error: unknown) => {
      log.warn('lock trigger failed', { ...about, error: errorText(error) })
    })
  }

  /**
   * WHO operated the lock: read when the edge fires, with a bounded wait for an operation that
   * lands a moment after it. Nobody named = a user filter refuses.
   */
  const runIfOperatedBy = async (
    principal: NonNullable<typeof leaf.principal>,
    occurrence: TriggerOccurrence & { readonly at: number },
  ): Promise<void> => {
    const readSlice = async (): Promise<Record<string, unknown> | null> => {
      const slice = await reads.capSlice(deviceId, leaf.cap)
      return slice.ok && typeof slice.slice === 'object' && slice.slice !== null
        ? Object.fromEntries(Object.entries(slice.slice))
        : null
    }
    const who = await awaitLockPrincipal(
      { readSlice, sleep: parts.sleep, now: () => clock.now() },
      occurrence.at,
    )
    if (lockPrincipalPasses(principal, deviceId, who)) {
      await run({ ...occurrence, ...lockPrincipalVarsOf(who) }, 'fired')
      return
    }
    const why =
      who === null ? 'the lock named nobody' : `the lock was operated by ${who.name ?? who.method}`
    log.debug(`lock trigger filtered — ${why}`, about)
    recordSkip(occurrence, `lock trigger filtered — ${why}`, false)
  }

  const watch = new BecomesWatch(becomesSpecOf(leaf), {
    timers: {
      set: (fn, ms) => clock.setTimeout(fn, ms),
      clear: (handle) => clock.clearTimeout(handle),
      now: () => clock.now(),
    },
    read,
    emit: land,
  })
  onStop(() => watch.dispose())
  const check = async (): Promise<void> => {
    const answer = await read()
    if (!answer.ok) return // a failed read changes nothing, and never cancels a hold (D49)
    watch.observe(answer.value)
  }
  let debounce: ReturnType<typeof clock.setTimeout> | undefined
  onStop(() => {
    if (debounce !== undefined) clock.clearTimeout(debounce)
  })
  onStop(
    host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged, deviceId }, () => {
      if (debounce !== undefined) clock.clearTimeout(debounce)
      debounce = clock.setTimeout(() => void check(), leaf.debounceMs ?? 0)
    }),
  )
  // the first check seeds what the field holds NOW without firing: a restart is not a transition
  checkNowAndEvery(check, parts)
}

/** ONE fire per (device, track); a rejected event is traced with its reason and never fires. */
function armDetection(
  leaf: LeafOf<'detection'>,
  path: string,
  { host, run, onStop }: TriggerParts,
): void {
  const log: AutomationLog = host.logger
  const filter = new DetectionTriggerFilter(leaf)
  onStop(
    host.eventBus.subscribe(
      { category: EventCategory.PipelineAnalyticsTrackLifecycle },
      (event) => {
        const decision = filter.evaluate(event.data, host.clock.now())
        if (decision.kind === 'ignore') return
        if (decision.kind === 'reject') {
          log.debug('detection trigger rejected an event', {
            tags: { deviceId: decision.vars.deviceId },
            reason: decision.reason,
          })
        }
        void run(
          {
            kind: 'detection',
            leaf: path,
            at: host.clock.now(),
            ...offeredVars('detection', decision.vars),
          },
          decision.reason,
          decision.kind === 'fire',
        )
      },
    ),
  )
}

/**
 * A parked object appeared or departed. The registry emits one event per transition; a dropped one
 * only misses a fire, because the `stationary-present` state reads the registry, not this event.
 */
function armStationary(
  leaf: LeafOf<'stationary'>,
  path: string,
  { host, run, onStop }: TriggerParts,
): void {
  const log: AutomationLog = host.logger
  onStop(
    host.eventBus.subscribe(
      { category: EventCategory.PipelineAnalyticsStationaryChanged },
      (event) => {
        const decision = evaluateStationaryTrigger(leaf, event.data)
        if (decision.kind === 'ignore') return
        if (decision.kind === 'reject') {
          log.debug('stationary trigger rejected an event', {
            tags: { deviceId: decision.vars.deviceId },
            reason: decision.reason,
          })
        }
        void run(
          {
            kind: 'stationary',
            leaf: path,
            at: host.clock.now(),
            ...offeredVars('stationary', decision.vars),
          },
          decision.reason,
          decision.kind === 'fire',
        )
      },
    ),
  )
}

/** A camera heard a listed label, or a level at or over the loud threshold; the producer already debounced it. */
function armAudio(leaf: LeafOf<'audio'>, path: string, { host, run, onStop }: TriggerParts): void {
  const log: AutomationLog = host.logger
  onStop(
    host.eventBus.subscribe({ category: EventCategory.PipelineAnalyticsAudioHeard }, (event) => {
      const decision = evaluateAudioTrigger(leaf, event.data)
      if (decision.kind === 'ignore') return
      if (decision.kind === 'malformed') {
        log.debug('audio trigger ignored a malformed event', {
          ...(decision.deviceId === null ? {} : { tags: { deviceId: decision.deviceId } }),
          reason: decision.why,
        })
        return
      }
      if (decision.kind === 'reject') {
        log.debug('audio trigger rejected an event', {
          tags: { deviceId: decision.vars.deviceId },
          reason: decision.reason,
        })
      }
      void run(
        {
          kind: 'audio',
          leaf: path,
          at: host.clock.now(),
          ...offeredVars('audio', decision.vars),
        },
        decision.reason,
        decision.kind === 'fire',
      )
    }),
  )
}

/** Read now, and again on every reconcile tick: an event that was dropped only delays. */
function checkNowAndEvery(
  check: () => Promise<void>,
  { host: { clock }, onStop }: TriggerParts,
): void {
  void check()
  const reconcile = clock.setInterval(() => void check(), RECONCILE_MS)
  onStop(() => clock.clearInterval(reconcile))
}
