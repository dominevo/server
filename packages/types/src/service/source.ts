/**
 * The addon's side of a service: `serviceSource(declaration, handlers)` is the whole provider of
 * `service-source`. The handlers answer about ONE thing each; the batch, the echo the hub checks
 * and the age past which an answer is no longer believed are kept here, once.
 */
import type { Locale } from '../i18n/locales.js'
import type {
  IServiceSourceProvider,
  ServiceRunAnswer,
  ServiceSourceItems,
  SourceListAnswer,
  SourceValueAnswer,
} from '../capabilities/service-source.cap.js'
import type { ServiceDeclaration } from './declaration.js'
import type {
  ServiceArgs,
  ServiceFreshness,
  ServiceReason,
  ServiceRow,
  ServiceScalar,
} from './refs.js'

/** Whom an answer is for. */
export interface ServiceReader {
  /** The person whose items count beside the house's; `null` = the house alone. */
  readonly forUserId: string | null
}

export interface ServiceValueAsk extends ServiceReader {
  /** `null`: the service has no items, or all of them together. */
  readonly item: string | null
  readonly value: string
  readonly args: ServiceArgs
}

export interface ServiceListAsk extends ServiceReader {
  readonly item: string | null
  readonly list: string
  readonly args: ServiceArgs
  readonly limit: number
}

export interface ServiceRunAsk extends ServiceReader {
  readonly item: string | null
  readonly actionId: string
  readonly args: ServiceArgs
}

export interface ServiceReading extends ServiceFreshness {
  readonly value: ServiceScalar | null
  readonly reason?: ServiceReason
}

export interface ServiceRows extends ServiceFreshness {
  readonly rows: ServiceRow[] | null
  readonly reason?: ServiceReason
}

export interface ServiceItemsAsk extends ServiceReader {
  readonly locale: Locale
}

export interface ServiceHandlers {
  /** Absent for a service with no items. */
  readonly items?: (ask: ServiceItemsAsk) => Promise<ServiceSourceItems>
  readonly read: (ask: ServiceValueAsk) => Promise<ServiceReading>
  /** Absent for a service with no lists. */
  readonly list?: (ask: ServiceListAsk) => Promise<ServiceRows>
  /** Absent for a service with no actions. */
  readonly run?: (ask: ServiceRunAsk) => Promise<ServiceRunAnswer>
  readonly now?: () => number
}

const FAILED: ServiceReading & ServiceRows = {
  value: null,
  rows: null,
  reason: 'read-failed',
  asOfMs: null,
  freshUntilMs: null,
}

/**
 * One provider of `service-source` for one service. `declaration` is a function where the texts
 * depend on the language asked.
 */
export function serviceSource(
  declaration: ServiceDeclaration | ((locale: Locale) => ServiceDeclaration),
  handlers: ServiceHandlers,
): IServiceSourceProvider {
  const declared = (locale: Locale): ServiceDeclaration =>
    typeof declaration === 'function' ? declaration(locale) : declaration
  const now = handlers.now ?? Date.now
  const { id, staleAfterMs } = declared('en')

  const own = (service: string): void => {
    if (service !== id) throw new Error(`this add-on offers the service "${id}", not "${service}"`)
  }
  const isExpired = (answer: ServiceFreshness): boolean =>
    answer.asOfMs !== null && now() - answer.asOfMs > staleAfterMs

  const readOne = async (ask: ServiceValueAsk): Promise<ServiceReading> => {
    // One value that cannot be read says so; the others of the batch are answered.
    const answer = await handlers.read(ask).catch(() => FAILED)
    if (answer.value === null || !isExpired(answer)) return answer
    return { ...answer, value: null, reason: 'expired' }
  }

  return {
    describe: async ({ locale = 'en' }) => [declared(locale)],
    listItems: async ({ service, forUserId, locale = 'en' }) => {
      own(service)
      return (await handlers.items?.({ forUserId, locale })) ?? { items: [], removed: [] }
    },
    read: async ({ service, forUserId, refs }) => {
      own(service)
      const answers = await Promise.all(
        refs.map(async (ref): Promise<SourceValueAnswer> => {
          const { item, value, args } = ref
          const { value: read, reason, ...age } = await readOne({ forUserId, item, value, args })
          return { ref, value: read, ...age, ...(reason === undefined ? {} : { reason }) }
        }),
      )
      return { answers }
    },
    readList: async ({ service, forUserId, ref }): Promise<SourceListAnswer> => {
      own(service)
      if (handlers.list === undefined) return { ref, ...FAILED, reason: 'no-binding' }
      const answer = await handlers.list({ forUserId, ...ref })
      if (answer.rows === null || !isExpired(answer)) return { ref, ...answer }
      return { ref, ...answer, rows: null, reason: 'expired' }
    },
    run: async ({ service, forUserId, item, actionId, args }) => {
      own(service)
      if (handlers.run === undefined) return { status: 'refused', message: 'no such action' }
      return handlers.run({ forUserId, item, actionId, args })
    },
  }
}
