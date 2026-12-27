/**
 * The service values one reader holds in memory: an automation, the scheduler engine, the
 * notification centre. `refresh` asks the hub, off the path of an event; `heldOf` answers from
 * memory, and is what a judgement that an event waits for reads (D49).
 *
 * A value is asked again when the service says it may differ (`freshUntilMs`), or when
 * `service.changed` names it, never on a fixed tick. A read that FAILED changes nothing and is
 * tried again; a read that ANSWERED "not known" is what is held from then on (D1287).
 */
import {
  SERVICE_READ_BATCH_MAX,
  type ServiceValueAnswer,
  type ServiceValueRef,
} from '../service/refs.js'

/** An answer is kept at least this long, whatever the service says: a reader is no polling loop. */
export const SERVICE_REREAD_MIN_MS = 60_000
/** And at most this long: `service.changed` is an event, and an event may be dropped. */
export const SERVICE_REREAD_MAX_MS = 10 * 60_000
/** How long past its time an answer is still held while the hub itself cannot be asked. */
export const SERVICE_HELD_PAST_MS = 10 * 60_000

/** Asks the services door: one answer per ref, in the same order. Rejects when it could not ask. */
export type LoadServiceValues = (
  refs: readonly ServiceValueRef[],
) => Promise<readonly ServiceValueAnswer[]>

/** What `service.changed` says: which service, and which item of it (`null` = any). */
export interface ServiceChange {
  readonly service: string
  readonly item: string | null
}

/** The same question gives the same key, in whatever order its arguments were written. */
export function serviceRefKey({ service, item, value, args }: ServiceValueRef): string {
  const sorted = Object.entries(args ?? {}).toSorted(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([service, item ?? null, value, sorted])
}

/** Read a payload of `service.changed`; `null` when it is not one. */
export function serviceChangeOf(data: unknown): ServiceChange | null {
  if (typeof data !== 'object' || data === null) return null
  const service: unknown = Reflect.get(data, 'service')
  const item: unknown = Reflect.get(data, 'item')
  return typeof service === 'string'
    ? { service, item: typeof item === 'string' ? item : null }
    : null
}

/** Can the change move this value? A ref with no item reads all of them together. */
export function changeConcerns({ service, item }: ServiceChange, ref: ServiceValueRef): boolean {
  if (service !== ref.service) return false
  return item === null || ref.item === undefined || item === ref.item
}

interface HeldAnswer {
  readonly ref: ServiceValueRef
  readonly answer: ServiceValueAnswer
  /** To when the service vouches for it, within the two bounds above. */
  readonly goodUntilMs: number
  /** When it is asked again: then, or at once after a change. */
  readonly dueAtMs: number
  /** Which read it came from: one that was overtaken does not replace a later one. */
  readonly turn: number
}

/** Ask in batches the door accepts. */
export async function readServiceValues(
  refs: readonly ServiceValueRef[],
  load: LoadServiceValues,
): Promise<readonly (ServiceValueAnswer | undefined)[]> {
  const answers: (ServiceValueAnswer | undefined)[] = []
  for (let at = 0; at < refs.length; at += SERVICE_READ_BATCH_MAX) {
    const batch = refs.slice(at, at + SERVICE_READ_BATCH_MAX)
    const read = await load(batch)
    answers.push(...batch.map((_, i) => read[i]))
  }
  return answers
}

export class ServiceValueDirectory {
  private readonly held = new Map<string, HeldAnswer>()
  private readonly changes: { readonly change: ServiceChange; readonly turn: number }[] = []
  private turn = 0
  private reading = 0
  private refreshing: Promise<void> | null = null
  private refreshingNext: Promise<void> | null = null
  private wanted: readonly ServiceValueRef[] = []

  constructor(
    private readonly load: LoadServiceValues,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** What is held for each ref, after asking for the ones that are due. A missing key is not known. */
  async read(refs: readonly ServiceValueRef[]): Promise<ReadonlyMap<string, ServiceValueAnswer>> {
    const wanted = new Map(refs.map((ref) => [serviceRefKey(ref), ref]))
    const now = this.now()
    const due = [...wanted].filter(([key]) => (this.held.get(key)?.dueAtMs ?? 0) <= now)
    if (due.length > 0) await this.ask(due)
    return this.heldOf(refs)
  }

  /** What is held for each ref now. Memory only. A missing key is not known. */
  heldOf(refs: readonly ServiceValueRef[]): ReadonlyMap<string, ServiceValueAnswer> {
    const now = this.now()
    return new Map(
      refs.map(serviceRefKey).flatMap((key): [string, ServiceValueAnswer][] => {
        const held = this.held.get(key)
        return held === undefined || !this.believed(held, now) ? [] : [[key, held.answer]]
      }),
    )
  }

  /**
   * Ask for the ones that are due, one read at a time: the calls that come while a read is out
   * share the one that follows it, of what is still due then. Nobody waits for more than those two,
   * however often the service says it changed. Never rejects.
   */
  refresh(refs: readonly ServiceValueRef[]): Promise<void> {
    this.wanted = refs
    if (this.refreshing === null) {
      this.refreshing = this.readWanted()
      return this.refreshing
    }
    this.refreshingNext ??= this.refreshing.then(() => {
      this.refreshingNext = null
      this.refreshing = this.readWanted()
      return this.refreshing
    })
    return this.refreshingNext
  }

  private async readWanted(): Promise<void> {
    await this.read(this.wanted)
    if (this.refreshingNext === null) this.refreshing = null
  }

  /** A held answer outlives its time only while the hub could not be asked, and not for long. */
  private believed(held: HeldAnswer, now: number): boolean {
    return now <= held.goodUntilMs + SERVICE_HELD_PAST_MS
  }

  private async ask(due: readonly (readonly [string, ServiceValueRef])[]): Promise<void> {
    this.turn += 1
    const turn = this.turn
    this.reading += 1
    try {
      const answers = await readServiceValues(
        due.map(([, ref]) => ref),
        this.load,
      )
      const readAtMs = this.now()
      due.forEach(([key, ref], i) => {
        const answer = answers[i]
        if (answer === undefined || (this.held.get(key)?.turn ?? 0) > turn) return
        // a change announced while this read was out may not be in its answer: ask again next time
        const overtaken = this.changes.some(
          (entry) => entry.turn >= turn && changeConcerns(entry.change, ref),
        )
        const wait = (answer.freshUntilMs ?? Infinity) - readAtMs
        const goodUntilMs =
          readAtMs + Math.min(Math.max(wait, SERVICE_REREAD_MIN_MS), SERVICE_REREAD_MAX_MS)
        const dueAtMs = overtaken ? 0 : goodUntilMs
        this.held.set(key, { ref, answer, goodUntilMs, dueAtMs, turn })
      })
    } catch {
      // not asked: what is held stays (D49), is still due, and is tried again at the next read
    } finally {
      this.reading -= 1
      if (this.reading === 0) this.changes.length = 0
    }
  }

  /** `service.changed`: the values it may have moved are due. Tells whether one held here is. */
  changed(change: ServiceChange): boolean {
    if (this.reading > 0) this.changes.push({ change, turn: this.turn })
    let any = this.reading > 0
    for (const [key, entry] of this.held) {
      if (!changeConcerns(change, entry.ref)) continue
      this.held.set(key, { ...entry, dueAtMs: 0 })
      any = true
    }
    return any
  }

  /** When the next of these values is due (0 = now: one was never read); `null` for no value. */
  nextDueAtMs(refs: readonly ServiceValueRef[]): number | null {
    const dues = refs.map((ref) => this.held.get(serviceRefKey(ref))?.dueAtMs ?? 0)
    return dues.length === 0 ? null : Math.min(...dues)
  }
}
