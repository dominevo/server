/**
 * The one engine of the timed summaries (D1291): when a window of a rule's schedule has closed, the
 * content of that window is built for the owner of the rule and sent once to each target.
 *
 * A window is DONE only when every target answered for good, and what is done is stored per target,
 * so a restart in the middle goes on where it stopped. Whatever cannot be known now (the people,
 * the content, a target, the send door) leaves the window owed: it is tried again until a newer
 * window closes, it is older than the lookback or it has nothing to say any more, and giving up
 * names who missed it and why. What is owed is logged when it starts, when it changes and when it
 * ends, not at every try.
 *
 * It does not wake up by itself: its addon calls `tick`, about once a minute. Every call to the addon
 * has a limit (`bounded-calls.ts`), so one that never answers holds up its own window only.
 */
import { errMsg } from '../../utils/err-msg.js'
import {
  logLeftOut,
  sameMisses,
  usableDestinations,
  type DestinationMiss,
} from '../chosen-destinations.js'
import { scheduleNamesUnreadModes } from '../schedule.js'
import { BoundedCalls, UnansweredCallError } from './bounded-calls.js'
import { doneThrough, settled, trying } from './summary-ledger.js'
import { TimedSummaryMemory, type TimedSummaryWithout } from './summary-memory.js'
import type {
  TimedSummaryDue,
  TimedSummaryLedger,
  TimedSummaryPerson,
  TimedSummaryProgress,
  TimedSummaryRule,
  TimedSummarySendOutcome,
  TimedSummarySource,
} from './summary-types.js'
import { lastSummaryWindow } from './summary-window.js'

const MINUTE_MS = 60_000
const RETRY_UNREAD_MS = 2 * MINUTE_MS
const RETRY_UNSEEN_TARGET_MS = 5 * MINUTE_MS
const RETRY_MAX_MS = 60 * MINUTE_MS
/** How far beyond the lookback a missed window is looked for: a weekly one is still named. */
const MISSED_SEARCH_MS = 8 * 24 * 60 * MINUTE_MS
const CALL_LIMIT_MS = MINUTE_MS
const NOT_CLOSED = 'too late to send could not be closed yet'
const NOT_LOOKED_AT = 'cannot be looked at: whether a window is due is not known'
const DESTINATIONS_OWED = 'destinations could not take it yet'

type Level = 'info' | 'warn'
type Meta = Readonly<Record<string, unknown>>
type Tried = Pick<TimedSummaryProgress, 'windowEndMs' | 'settledTargetIds'>

export class TimedSummaryEngine<
  TRule extends TimedSummaryRule,
  TConfig,
  TMessage,
  TPerson extends TimedSummaryPerson,
> {
  private running = false
  private readonly memory = new TimedSummaryMemory()
  /** When the last pass ran: after a long gap a window may have been missed. */
  private lastPassMs: number | null = null
  private passError: string | null = null

  private readonly calls: BoundedCalls

  constructor(private readonly source: TimedSummarySource<TRule, TConfig, TMessage, TPerson>) {
    this.calls = new BoundedCalls(source.callLimitMs ?? CALL_LIMIT_MS, (call) =>
      source.logger.warn(`${source.name}: a read that never answered is started again`, {
        meta: { call },
      }),
    )
  }

  /** One pass over every rule. Never overlaps itself, never throws. */
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      await this.pass()
      this.passError = null
    } catch (err: unknown) {
      const error = errMsg(err)
      if (error !== this.passError) {
        this.source.logger.warn(`${this.source.name}: this pass failed; what is due stays owed`, {
          meta: { error },
        })
      }
      this.passError = error
    } finally {
      this.running = false
    }
  }

  private async pass(): Promise<void> {
    const { source, memory } = this
    const { rules, unreadable } = await this.calls.read('store.list', () => source.store.list())
    for (const { id: ruleId } of unreadable) {
      if (!memory.first(`${ruleId}:row`)) continue
      source.logger.warn(`${source.name} not sent: its stored rule cannot be read`, {
        meta: { ruleId },
      })
    }
    memory.retain([...rules, ...unreadable].map(({ id }) => id))
    const now = source.now()
    const wasAway = this.lastPassMs === null || now - this.lastPassMs > source.lookbackMs
    const due: TimedSummaryDue<TRule, TConfig>[] = []
    for (const rule of rules) {
      if (!rule.enabled) continue
      const summary = await this.lookAt(rule, wasAway)
      if (summary !== null) due.push(summary)
    }
    if (due.length > 0) await this.runAll(due)
    this.lastPassMs = now
  }

  /** Closes what is too old to send, and answers what is due. Never throws. */
  private async lookAt(
    rule: TRule,
    wasAway: boolean,
  ): Promise<TimedSummaryDue<TRule, TConfig> | null> {
    let failure = NOT_CLOSED
    try {
      const current = await this.giveUpExpired(rule)
      if (current === null) return null
      failure = NOT_LOOKED_AT
      const summary = this.dueOf(current)
      failure = NOT_CLOSED
      if (summary === null && wasAway) await this.closeMissed(current)
      return summary
    } catch (err: unknown) {
      this.trouble(rule, failure, { error: errMsg(err) })
      return null
    }
  }

  private async runAll(due: readonly TimedSummaryDue<TRule, TConfig>[]): Promise<void> {
    let people: readonly TPerson[]
    try {
      people = await this.people()
    } catch (err: unknown) {
      for (const summary of due) {
        this.owe(summary, `the people cannot be read: ${errMsg(err)}`, MINUTE_MS)
      }
      return
    }
    for (const summary of due) {
      try {
        await this.run(summary, people)
      } catch (err: unknown) {
        this.owe(summary, `failed: ${errMsg(err)}`, MINUTE_MS)
      }
    }
  }

  private people(): Promise<readonly TPerson[]> {
    return this.calls.read('people', () => this.source.people())
  }

  private stored(ruleId: string): Promise<TRule | null> {
    return this.calls.call('store.get', [ruleId], () => this.source.store.get(ruleId))
  }

  /** One change of a rule at a time, of whatever window: a late one must not undo a newer one. */
  private note(
    ruleId: string,
    change: (ledger: TimedSummaryLedger) => TimedSummaryLedger,
  ): Promise<boolean> {
    return this.calls.call('store.note', [ruleId], () => this.source.store.note(ruleId, change))
  }

  private extrasOf(rule: TRule, meta: Meta) {
    const deviceId = this.source.deviceIdOf?.(rule)
    return {
      ...(deviceId === undefined ? {} : { tags: { deviceId } }),
      meta: { ruleId: rule.id, ...meta },
    }
  }

  private say(level: Level, rule: TRule, what: string, meta: Meta): void {
    this.source.logger[level](`${this.source.name} ${what}`, this.extrasOf(rule, meta))
  }

  /** Says what keeps a rule from being looked at, once for as long as it lasts. */
  private trouble(rule: TRule, what: string, meta: Meta): void {
    if (this.memory.newTrouble(rule.id, JSON.stringify([what, meta]))) {
      this.say('warn', rule, what, meta)
    }
  }

  /** Says something about a window once, also when what comes after it fails and is tried again. */
  private sayOnce(level: Level, rule: TRule, windowEndMs: number, what: string, meta: Meta): void {
    if (!this.memory.first(JSON.stringify([rule.id, windowEndMs, what]))) return
    this.say(level, rule, what, { windowEndMs, ...meta })
  }

  /** Windows that closed at or before this are not owed. */
  private doneWith(rule: TRule): number {
    return Math.max(rule.generatedAt ?? 0, this.source.floorMs?.(rule) ?? 0)
  }

  private dueOf(rule: TRule): TimedSummaryDue<TRule, TConfig> | null {
    const { source, memory } = this
    const read = source.plan(rule)
    if (!read.ok) {
      if (memory.first(`${rule.id}:config:${String(rule.rev)}`)) {
        const { fields } = read
        this.say('warn', rule, 'not sent: its stored settings cannot be used', { fields })
      }
      return null
    }
    const { schedule } = read.plan
    const site = source.site?.()
    if (scheduleNamesUnreadModes(schedule, site)) {
      const why = 'its schedule depends on the season or a holiday, which cannot be read'
      this.trouble(rule, `is never due: ${why}`, {})
      return null
    }
    const now = source.now()
    const { lookbackMs } = source
    const window = lastSummaryWindow({ schedule, nowMs: now, lookbackMs, site })
    const doneWith = this.doneWith(rule)
    memory.noTrouble(rule.id)
    if (window === null || doneWith >= window.endMs) return null
    const wait = memory.waitFor(rule.id, window.endMs)
    return wait !== null && now < wait.untilMs ? null : { rule, plan: read.plan, window }
  }

  /** Leaves the window owed; said only when it is new or changed. `without`: absent = as it was. */
  private owe(
    { rule, window }: TimedSummaryDue<TRule, TConfig>,
    why: string,
    retryMs: number,
    without?: TimedSummaryWithout,
  ): void {
    const known = this.memory.waitFor(rule.id, window.endMs)
    const { owed, leftOut } = without ?? known ?? { owed: [], leftOut: [] }
    const untilMs = this.source.now() + retryMs
    this.memory.wait(rule.id, { windowEndMs: window.endMs, untilMs, why, owed, leftOut })
    if (known !== null && known.why === why && sameMisses(known.owed, owed)) return
    const meta = { windowEndMs: window.endMs, why, owed }
    this.say('warn', rule, 'not sent yet; it stays owed', meta)
  }

  private missedOf(rule: TRule, tried: Tried): readonly DestinationMiss[] {
    const read = this.source.plan(rule)
    return this.memory.missedOf(rule.id, read.ok ? read.plan.targetIds : [], tried)
  }

  /** The window that was tried and never completed, when it is not the one that ends at `except`. */
  private unfinished(rule: TRule, except?: number): Tried | null {
    const wait = this.memory.waitOf(rule.id)
    const tried: Tried | null =
      rule.progress ??
      (wait === null ? null : { windowEndMs: wait.windowEndMs, settledTargetIds: [] })
    if (tried === null || tried.windowEndMs === except) return null
    return tried.windowEndMs > (rule.generatedAt ?? 0) ? tried : null
  }

  /**
   * Closes a window that was tried, never completed and is now too old to send. Answers the rule
   * as it is stored then; `null`: it is gone.
   */
  private async giveUpExpired(rule: TRule): Promise<TRule | null> {
    const { source, memory } = this
    const tried = this.unfinished(rule)
    if (tried === null || source.now() - tried.windowEndMs <= source.lookbackMs) return rule
    const { windowEndMs } = tried
    const missed = this.missedOf(rule, tried)
    this.sayOnce('warn', rule, windowEndMs, 'given up: too late to send it', { missed })
    memory.done(rule.id)
    await this.note(rule.id, doneThrough(windowEndMs))
    return this.stored(rule.id)
  }

  /**
   * Closes a window nobody tried and that is now too old to send. The hub was off, or the rule was:
   * which of the two is not stored, so the line does not call it missed.
   */
  private async closeMissed(rule: TRule): Promise<void> {
    const { source } = this
    const read = source.plan(rule)
    if (!read.ok || this.memory.waitOf(rule.id) !== null) return
    const now = source.now()
    const window = lastSummaryWindow({
      schedule: read.plan.schedule,
      nowMs: now,
      lookbackMs: source.lookbackMs + MISSED_SEARCH_MS,
      site: source.site?.(),
    })
    if (window === null || window.endMs <= Math.max(this.doneWith(rule), rule.createdAt)) return
    const why = 'its window closed too long ago, while the hub or the rule was off'
    this.sayOnce('info', rule, window.endMs, `not sent: ${why}`, { lateMs: now - window.endMs })
    await this.note(rule.id, doneThrough(window.endMs))
  }

  /** Names who missed an older window that this one takes the place of. */
  private replaceOlder({ rule, window }: TimedSummaryDue<TRule, TConfig>): void {
    const older = this.unfinished(rule, window.endMs)
    if (older === null) return
    const { windowEndMs } = older
    if (!this.memory.first(`${rule.id}:replaced:${String(windowEndMs)}`)) return
    this.say('warn', rule, 'never completed; a newer one takes its place', {
      windowEndMs,
      missed: this.missedOf(rule, older),
      newer: window.endMs,
    })
  }

  private async finish(
    { rule, window }: TimedSummaryDue<TRule, TConfig>,
    how: string,
    meta: Meta = {},
  ): Promise<void> {
    await this.note(rule.id, doneThrough(window.endMs))
    this.memory.done(rule.id)
    this.say('info', rule, how, { windowEndMs: window.endMs, ...meta })
  }

  /**
   * Closes a window with nothing (more) to send. A destination an earlier try left owed never gets
   * it now, and is named. One that only waited for the content to be read missed nothing.
   */
  private async close(
    due: TimedSummaryDue<TRule, TConfig>,
    why: string,
    extra: Meta = {},
  ): Promise<void> {
    const { rule, window } = due
    const tried = rule.progress?.windowEndMs === window.endMs ? rule.progress : null
    const wait = this.memory.waitFor(rule.id, window.endMs)
    const wasOwed = tried !== null && (wait === null || wait.owed.length > 0)
    const missed = wasOwed ? this.missedOf(rule, tried) : []
    if (missed.length === 0) {
      await this.finish(due, `not sent: ${why}`, extra)
      return
    }
    this.sayOnce('warn', rule, window.endMs, `given up: ${why}`, { ...extra, missed })
    await this.finish(due, 'closed')
  }

  private async run(
    due: TimedSummaryDue<TRule, TConfig>,
    people: readonly TPerson[],
  ): Promise<void> {
    const { source } = this
    const { rule, window } = due
    const nowMs = source.now()
    this.replaceOlder(due)
    const recipient = people.find((person) => person.id === rule.ownerUserId)
    const access = source.accessOf(recipient)
    if (access.kind === 'unknown') {
      this.owe(due, access.why, RETRY_UNREAD_MS)
      return
    }
    if (access.kind === 'refused' || recipient === undefined) {
      const why = access.kind === 'refused' ? access.why : 'its owner no longer exists'
      await this.close(due, why, { ownerUserId: rule.ownerUserId })
      return
    }
    const known = rule.progress?.windowEndMs === window.endMs ? rule.progress : null
    if (known === null && !(await this.note(rule.id, trying(window.endMs, nowMs)))) return
    const firstTriedMs = known?.firstTriedMs ?? nowMs
    const content = await this.calls.call('build', [rule.id, String(window.endMs)], () =>
      source.build({ ...due, recipient, nowMs, firstTriedMs }),
    )
    if (content.kind === 'unread') {
      this.owe(due, content.why, content.retryMs ?? RETRY_UNREAD_MS)
      return
    }
    if (content.kind === 'nothing') {
      await this.close(due, content.why)
      return
    }
    await this.handOver(due, known?.settledTargetIds ?? [], content.message, content.facts ?? {})
  }

  private async handOver(
    due: TimedSummaryDue<TRule, TConfig>,
    done: readonly string[],
    message: TMessage,
    facts: Meta,
  ): Promise<void> {
    const { source } = this
    const { rule, plan, window } = due
    const meta = { windowEndMs: window.endMs }
    const wait = this.memory.waitFor(rule.id, window.endMs)
    const usable = await usableDestinations(
      {
        targets: () => this.calls.read('targets', () => source.targets()),
        // Read again: the people of this pass were read before the content was built.
        isAdmin: async (userId) =>
          (await this.people()).some((person) => person.id === userId && person.isAdmin),
      },
      rule.ownerUserId,
      [...new Set(plan.targetIds)].filter((id) => !done.includes(id)),
    )
    const { leftOut } = usable
    const extras = this.extrasOf(rule, meta)
    logLeftOut(source.logger, source.name, extras, leftOut, wait?.leftOut ?? [])
    const owed: DestinationMiss[] = [...usable.unchecked]
    let retryMs = owed.length > 0 ? RETRY_UNSEEN_TARGET_MS : RETRY_MAX_MS
    let handedOver = 0
    try {
      for (const targetId of usable.ready) {
        // The rule as it is NOW: edited, switched off or deleted while the content was built, it is
        // looked at again from the start on the next pass.
        const current = await this.stored(rule.id)
        if (current === null || !current.enabled || current.rev !== rule.rev) {
          this.say('info', rule, 'changed while it was prepared; looked at again', meta)
          return
        }
        const outcome = await this.send(due, targetId, message)
        if (outcome.kind === 'owed') {
          const { why: reason, detail } = outcome
          owed.push({ targetId, reason, ...(detail === undefined ? {} : { detail }) })
          retryMs = Math.min(retryMs, outcome.retryMs)
          continue
        }
        const taken = outcome.why === undefined
        if (taken) handedOver += 1
        if (taken && wait?.owed.some((miss) => miss.targetId === targetId) === true) {
          const what = 'handed over to a destination it was owed to'
          this.say('info', rule, what, { ...meta, targetId })
        }
        if (!taken) {
          if (this.memory.first(JSON.stringify([rule.id, window.endMs, 'refused', targetId]))) {
            source.logger.warn(
              `${source.name}: a chosen destination cannot be used`,
              this.extrasOf(rule, { ...meta, targetId, reason: outcome.why }),
            )
          }
        }
        await this.note(rule.id, settled(window.endMs, targetId, source.now(), taken))
      }
      if (owed.length > 0) {
        this.owe(due, DESTINATIONS_OWED, retryMs, { owed, leftOut })
        return
      }
      await this.finish(due, 'handed over', { ...facts, targets: handedOver })
    } catch (err: unknown) {
      // Who was left out is kept: it was said, and is not said again at the next try.
      this.owe(due, `failed: ${errMsg(err)}`, MINUTE_MS, { owed, leftOut })
    }
  }

  private async send(
    due: TimedSummaryDue<TRule, TConfig>,
    targetId: string,
    message: TMessage,
  ): Promise<TimedSummarySendOutcome> {
    const { keyPrefix, lookbackMs, send } = this.source
    const windowEndMs = due.window.endMs
    const occurrenceKey = `${keyPrefix}:${due.rule.id}:${String(windowEndMs)}`
    const notAfter = windowEndMs + lookbackMs
    try {
      return await this.calls.call('send', [occurrenceKey, targetId], () =>
        send({ ...due, occurrenceKey, targetId, message, notAfter }),
      )
    } catch (err: unknown) {
      const mayBeOut = err instanceof UnansweredCallError ? '; it may have gone out' : ''
      const detail = `${errMsg(err)}${mayBeOut}`
      return { kind: 'owed', why: 'not-stored', detail, retryMs: MINUTE_MS }
    }
  }
}
