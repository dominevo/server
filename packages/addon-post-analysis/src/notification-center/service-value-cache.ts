/**
 * The service values the `serviceValue` rule gate reads (planning#1662, D1301).
 *
 * Same contract as {@link NcDeviceReadingCache}: the gate runs per event, so it reads memory and
 * never asks. Each rule's value is read as its owner, so two people's rules never share an answer.
 * The 30 s reload tick asks only for what is due (`ServiceValueDirectory`), and `service.changed`
 * makes a value due at once.
 */
import {
  changeConcerns,
  type IScopedLogger,
  type NcServiceGateReading,
  type NcServiceValueCondition,
  readServiceValues,
  serviceChangeOf,
  serviceGateOf,
  serviceRefKey,
  type ServiceValueAnswer,
  ServiceValueDirectory,
  type ServiceValueRef,
} from '@dominevo/types'
import type { NcServicesDoor } from './services-door.js'

/** One gate to watch; no owner = a rule of the house. */
export interface NcWatchedServiceValue {
  readonly ownerUserId: string | undefined
  readonly ref: ServiceValueRef
}

export interface NcServiceValueCacheDeps {
  readonly logger: IScopedLogger
  /** Absent = no service can be read on this node: every gate is not known. */
  readonly services?: NcServicesDoor
  readonly now?: () => number
}

interface OwnerValues {
  readonly refs: readonly ServiceValueRef[]
  readonly directory: ServiceValueDirectory
  readonly answers: ReadonlyMap<string, ServiceValueAnswer>
}

function isKnown(answers: ReadonlyMap<string, ServiceValueAnswer>, ref: ServiceValueRef): boolean {
  const answer = answers.get(serviceRefKey(ref))
  return answer !== undefined && answer.value !== null
}

export class NcServiceValueCache {
  private owners: ReadonlyMap<string | undefined, OwnerValues> = new Map()
  /** The values last said to be not known, so the log says a change and not every tick. */
  private unknown: ReadonlySet<string> = new Set()

  constructor(private readonly deps: NcServiceValueCacheDeps) {}

  /** The door a save is checked against; absent as in {@link NcServiceValueCacheDeps}. */
  get services(): NcServicesDoor | undefined {
    return this.deps.services
  }

  /** Hold a value from now: a rule just saved must not wait for the next tick to know it. */
  async prime(gate: NcWatchedServiceValue): Promise<void> {
    const held = [...this.owners].flatMap(([ownerUserId, { refs }]) =>
      refs.map((ref) => ({ ownerUserId, ref })),
    )
    this.setWatched([...held, gate])
    await this.refresh()
  }

  setWatched(watched: readonly NcWatchedServiceValue[]): void {
    const wanted = new Map<string | undefined, ServiceValueRef[]>()
    for (const { ownerUserId, ref } of watched) {
      wanted.set(ownerUserId, [...(wanted.get(ownerUserId) ?? []), ref])
    }
    this.owners = new Map(
      [...wanted].map(([owner, refs]): [string | undefined, OwnerValues] => {
        const held = this.owners.get(owner)
        const directory = held?.directory ?? this.directoryOf(owner)
        return [owner, { refs, directory, answers: held?.answers ?? new Map() }]
      }),
    )
  }

  private directoryOf(owner: string | undefined): ServiceValueDirectory {
    return new ServiceValueDirectory(async (refs) => this.load(owner, refs), this.deps.now)
  }

  private async load(
    owner: string | undefined,
    refs: readonly ServiceValueRef[],
  ): Promise<readonly ServiceValueAnswer[]> {
    const { services, logger } = this.deps
    if (services === undefined) throw new Error('the services are not wired on this node')
    try {
      return await services.read(owner, refs)
    } catch (err: unknown) {
      logger.warn('service-value gate: the read failed, keeping the last answers', {
        meta: { values: refs.length, error: String(err) },
      })
      throw err
    }
  }

  /** Hot-path read. No I/O. */
  gateOf(condition: NcServiceValueCondition, owner: string | undefined): NcServiceGateReading {
    return serviceGateOf(
      condition,
      this.owners.get(owner)?.answers.get(serviceRefKey(condition.ref)),
    )
  }

  /** One fresh read for a tester: an unsaved rule is not watched. Never throws. */
  async readFresh(
    condition: NcServiceValueCondition,
    owner: string | undefined,
  ): Promise<NcServiceGateReading> {
    const answers = await readServiceValues([condition.ref], (refs) =>
      this.load(owner, refs),
    ).catch(() => [])
    return serviceGateOf(condition, answers[0])
  }

  /** Ask for what is due, for every owner: one read of each at a time. Never throws. */
  async refresh(): Promise<void> {
    await Promise.all(
      [...this.owners].map(async ([owner, { refs, directory }]) => {
        await directory.refresh(refs)
        const answers = directory.heldOf(refs)
        const now = this.owners.get(owner)
        if (now === undefined) return
        this.owners = new Map([...this.owners, [owner, { ...now, answers }]])
      }),
    )
    this.sayUnknown()
  }

  /** A `service.changed` payload: read again what it may have moved. */
  async changed(data: unknown): Promise<void> {
    const change = serviceChangeOf(data)
    if (change === null) return
    const moved = [...this.owners.values()].filter(({ directory, refs, answers }) => {
      const isHeld = directory.changed(change)
      return isHeld || refs.some((ref) => changeConcerns(change, ref) && !isKnown(answers, ref))
    })
    if (moved.length > 0) await this.refresh()
  }

  /** The door, or an add-on that offers a service, came up: ask now for what is not known. */
  async askUnknown(): Promise<void> {
    const unknown = [...this.owners.values()].flatMap(({ directory, refs, answers }) =>
      refs.filter((ref) => !isKnown(answers, ref)).map((ref) => ({ directory, ref })),
    )
    for (const { directory, ref } of unknown) {
      directory.changed({ service: ref.service, item: ref.item ?? null })
    }
    if (unknown.length > 0) await this.refresh()
  }

  private sayUnknown(): void {
    const unknown = new Set<string>()
    for (const [owner, { refs, answers }] of this.owners) {
      // what one person's service says, or does not, is not for the log
      if (owner !== undefined) continue
      for (const ref of refs) {
        const key = serviceRefKey(ref)
        const answer = answers.get(key)
        if (answer !== undefined && answer.value !== null) continue
        unknown.add(key)
        if (this.unknown.has(key)) continue
        // Not the item: a rule of the house may name one that is one person's.
        this.deps.logger.info(
          'service-value gate: the value is not known, each rule does as it says',
          {
            meta: {
              service: ref.service,
              value: ref.value,
              reason: answer?.reason ?? 'read-failed',
            },
          },
        )
      }
    }
    this.unknown = unknown
  }
}
