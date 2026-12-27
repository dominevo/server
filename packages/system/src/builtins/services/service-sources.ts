/**
 * The `service-source` providers as the door asks them: every call bounded in time, every answer
 * checked against the contract. An addon that does not answer is `unavailable`, never read as
 * "offers nothing" (D315), and one that hung is left alone for a while.
 */
import {
  ServiceDeclarationSchema,
  type IScopedLogger,
  type IServiceSourceProvider,
  type Locale,
  type ServiceDeclaration,
} from '@dominevo/types'
import { z } from 'zod'
import type { InstalledSources } from './addon-roster.js'
import {
  type Deadline,
  type RestingSources,
  SERVICE_REST_MS,
  SERVICE_ROSTER_TIMEOUT_MS,
  waitAtMost,
} from './source-patience.js'

export const SERVICE_SOURCE_CAP = 'service-source'

/** One running addon that offers services. */
export interface ServiceSourceEntry {
  readonly addonId: string
  readonly provider: IServiceSourceProvider
}

/** Who can be asked now, and (read at the same time) who is installed. */
export interface ServiceSources {
  readonly running: readonly ServiceSourceEntry[]
  readonly installed: Promise<InstalledSources>
}

/** One service, and the addon that answers for it. */
export interface OfferedService {
  readonly addonId: string
  readonly provider: IServiceSourceProvider
  readonly service: ServiceDeclaration
}

export interface OfferedServices {
  readonly offered: readonly OfferedService[]
  /** Addons whose services are not known now. */
  readonly unavailable: readonly string[]
  /** `false`: a service that is not in `offered` is not known, not absent. */
  readonly complete: boolean
}

/** What a source answered, or that it did not. */
export type SourceAnswer<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'failed' }

/**
 * Every running addon that offers services. A registry key of another node reads
 * `<addonId>@<nodeId>`; the hub's own copy wins.
 */
export function serviceSourcesOf(
  entries: readonly (readonly [string, IServiceSourceProvider])[],
): readonly ServiceSourceEntry[] {
  const byAddon = new Map<string, IServiceSourceProvider>()
  const hubFirst = entries.toSorted(([a], [b]) => Number(a.includes('@')) - Number(b.includes('@')))
  for (const [key, provider] of hubFirst) {
    const [addonId = key] = key.split('@')
    if (!byAddon.has(addonId)) byAddon.set(addonId, provider)
  }
  return [...byAddon]
    .map(([addonId, provider]) => ({ addonId, provider }))
    .toSorted((a, b) => a.addonId.localeCompare(b.addonId))
}

interface AskOptions<T> {
  readonly addonId: string
  readonly verb: string
  readonly call: () => Promise<unknown>
  readonly schema: z.ZodType<T>
  readonly timeoutMs: number
  readonly logger: IScopedLogger
}

/**
 * One question to one source. With `resting`, a source that hangs is not asked again for a while:
 * that is for `describe`, which every reader waits for. Any other slow answer costs only who asked.
 * The words of a `run` that failed stay out of the log: they may repeat what the person typed.
 */
export async function askSource<T>(
  options: AskOptions<T>,
  resting?: RestingSources,
): Promise<SourceAnswer<T>> {
  const { addonId, verb, call, schema, timeoutMs, logger } = options
  if (timeoutMs <= 0 || resting?.isResting(addonId) === true) return { status: 'failed' }
  const answer = await waitAtMost(timeoutMs, async () => schema.parse(await call()))
  if (answer.status === 'ok') return answer
  if (answer.status === 'hung') resting?.rest(addonId)
  const why = answer.status === 'hung' ? 'no answer in time' : answer.error
  logger.warn('services: the add-on did not answer', {
    meta: {
      addonId,
      verb,
      ...(verb === 'run' && answer.status === 'failed' ? {} : { error: why }),
      ...(answer.status === 'hung' && resting !== undefined
        ? { notAskedAgainForMs: SERVICE_REST_MS }
        : {}),
    },
  })
  return { status: 'failed' }
}

/** The declarations of one addon, each by its own schema: one that does not parse costs only itself. */
function readableServices(
  addonId: string,
  answered: readonly unknown[],
  logger: IScopedLogger,
): readonly ServiceDeclaration[] {
  return answered.flatMap((value) => {
    const parsed = ServiceDeclarationSchema.safeParse(value)
    if (parsed.success) return [parsed.data]
    logger.warn('services: a service of an add-on cannot be read and is left out', {
      meta: { addonId, fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
    })
    return []
  })
}

interface OfferOptions {
  readonly locale: Locale | undefined
  readonly deadline: Deadline
  readonly resting: RestingSources
  readonly logger: IScopedLogger
}

/**
 * What every addon offers now, all asked together with the roster of the installed ones. Of two
 * services with one id the first addon's stays.
 */
export async function offeredServices(
  { running, installed }: ServiceSources,
  { locale, deadline, resting, logger }: OfferOptions,
): Promise<OfferedServices> {
  const described = Promise.all(
    running.map(async ({ addonId, provider }) => {
      const answer = await askSource(
        {
          addonId,
          verb: 'describe',
          call: () => Promise.resolve(provider.describe(locale === undefined ? {} : { locale })),
          schema: z.array(z.unknown()),
          timeoutMs: deadline.left(SERVICE_ROSTER_TIMEOUT_MS),
          logger,
        },
        resting,
      )
      if (answer.status !== 'ok') return { addonId, offered: null }
      const services = readableServices(addonId, answer.value, logger)
      return { addonId, offered: services.map((service) => ({ addonId, provider, service })) }
    }),
  )
  const [answers, roster] = await Promise.all([described, installed])
  const byId = new Map<string, OfferedService>()
  for (const entry of answers.flatMap(({ offered }) => offered ?? [])) {
    const first = byId.get(entry.service.id)
    if (first === undefined) byId.set(entry.service.id, entry)
    else {
      logger.warn('services: two add-ons offer a service with the same id; the first one stays', {
        meta: { service: entry.service.id, kept: first.addonId, leftOut: entry.addonId },
      })
    }
  }
  const answering = answers.filter(({ offered }) => offered !== null).map(({ addonId }) => addonId)
  const unavailable = [...new Set([...roster.addonIds, ...running.map(({ addonId }) => addonId)])]
    .filter((addonId) => !answering.includes(addonId))
    .toSorted((a, b) => a.localeCompare(b))
  return {
    offered: [...byId.values()],
    unavailable,
    complete: roster.known && unavailable.length === 0,
  }
}
