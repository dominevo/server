/**
 * The gate every addon-declared event passes through before it leaves the
 * emitting process (planning#855).
 *
 * `emitAddonEvent` builds an `addon.event`; this wrapper around the addon's
 * `ctx.eventBus` checks that the addon DECLARED the kind and that the payload
 * satisfies the declared schema, and stamps the source from the addon id — a
 * payload can never name another addon. A refusal is logged once per kind and
 * reason (D391: a branch that drops work says so), never thrown.
 */
import { EventCategory } from '@dominevo/types/addon'
import type {
  DefinedAddonEvent,
  EventFilter,
  IEventBus,
  IScopedLogger,
  KnownEventCategory,
  SystemEvent,
  TypedEventFilter,
  TypedSystemEvent,
} from '@dominevo/types'

export interface AddonEventGateOptions {
  readonly addonId: string
  /** The kinds the addon declares. */
  readonly kinds: readonly DefinedAddonEvent[]
  readonly logger: IScopedLogger
}

class AddonEventGate implements IEventBus {
  private readonly byKind: ReadonlyMap<string, DefinedAddonEvent>
  private readonly warned = new Set<string>()

  constructor(
    private readonly inner: IEventBus,
    private readonly options: AddonEventGateOptions,
  ) {
    this.byKind = new Map(options.kinds.map((k) => [k.kind, k]))
  }

  emit<C extends KnownEventCategory>(event: TypedSystemEvent<C>): void
  emit(event: SystemEvent): void
  emit(event: SystemEvent): void {
    if (event.category !== EventCategory.AddonEvent) {
      this.inner.emit(event)
      return
    }
    const kind = event.data['kind']
    if (typeof kind !== 'string') {
      this.refuse('(no kind)', 'kind', 'an addon.event without a kind name')
      return
    }
    const defined = this.byKind.get(kind)
    if (defined === undefined) {
      this.refuse(kind, 'undeclared', `event kind "${kind}" is not declared by this addon`)
      return
    }
    const parsed = defined.schema.safeParse(event.data['payload'])
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      this.refuse(kind, 'payload', `event kind "${kind}" refused: payload ${why}`)
      return
    }
    this.inner.emit({
      ...event,
      source: { type: 'addon', id: this.options.addonId, addonId: this.options.addonId },
    })
  }

  subscribe<C extends KnownEventCategory>(
    filter: TypedEventFilter<C>,
    handler: (event: TypedSystemEvent<C>) => void,
  ): () => void
  subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void
  subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void {
    return this.inner.subscribe(filter, handler)
  }

  getRecent(filter?: EventFilter, limit?: number): readonly SystemEvent[] {
    return this.inner.getRecent(filter, limit)
  }

  private refuse(kind: string, reason: string, message: string): void {
    const key = `${kind}:${reason}`
    if (this.warned.has(key)) return
    this.warned.add(key)
    this.options.logger.warn(`addon event dropped — ${message}`)
  }
}

/** Wrap an addon's event bus so only declared, well-formed addon events leave it. */
export function guardAddonEvents(bus: IEventBus, options: AddonEventGateOptions): IEventBus {
  return new AddonEventGate(bus, options)
}
