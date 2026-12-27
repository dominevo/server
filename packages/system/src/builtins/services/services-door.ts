/**
 * The door to every service (planning#1662, D1286). For each question it asks the add-ons what
 * they offer, decides who may see what, and only then asks the service itself. It keeps no
 * answer between two calls: the service has its own cache, and a second one here could only be older.
 */
import {
  describeService,
  forbiddenError,
  isStampedAs,
  ServiceRunAnswerSchema,
  ServiceSourceItemsSchema,
  SERVICES_OWNER_READER,
  SourceListAnswerSchema,
  SourceValueAnswerSchema,
  type CapCaller,
  type IScopedLogger,
  type IServicesProvider,
  type Locale,
  type ServiceArgs,
  type ServiceItemsAnswer,
  type ServiceList,
  type ServiceListAnswer,
  type ServiceListRef,
  type ServiceReason,
  type ServiceRunResult,
  type ServiceUsageAnswer,
  type ServiceSourceItems,
  type ServiceValue,
  type ServiceValueAnswer,
  type ServiceValueRef,
  type SourceValueAnswer,
  type SourceValueRef,
  argsFit,
  sameArgs,
} from '@dominevo/types'
import { z } from 'zod'
import { listAnswer, noRows, noValue, valueAnswer } from './service-answers.js'
import {
  couldRun,
  isOwnItem,
  judgeItem,
  mayRun,
  mayUse,
  readerOf,
  THE_HOUSE,
  shownItem,
  visibleItems,
  readerOfOwner,
  type OwnerAccount,
  type Reader,
} from './service-reader.js'
import {
  askSource,
  offeredServices,
  type OfferedService,
  type OfferedServices,
  type ServiceSources,
  type SourceAnswer,
} from './service-sources.js'
import { mentionsOfService, usageAnswer, type UsageSource } from './service-usage.js'
import {
  type Deadline,
  RestingSources,
  SERVICE_READ_TIMEOUT_MS,
  SERVICE_RUN_TIMEOUT_MS,
  startDeadline,
} from './source-patience.js'

export interface ServicesDoorDeps {
  /** The addons that store what can name a service. */
  readonly usage: readonly UsageSource[]
  readonly logger: IScopedLogger
  /** Every addon that offers services: asked once per question. */
  readonly sources: () => ServiceSources
  /** The hub's accounts, for a read on behalf of one. Rejects when they cannot be read. */
  readonly accounts: () => Promise<readonly OwnerAccount[]>
}

const NO_ITEMS: ServiceSourceItems = { items: [], removed: [] }

/** A ref that may be asked, and where its answer goes. */
interface Askable {
  readonly slot: number
  readonly declared: ServiceValue
  readonly ref: SourceValueRef
}

type Found =
  | { readonly status: 'found'; readonly entry: OfferedService }
  | { readonly status: 'missing'; readonly reason: 'not-visible' | 'read-failed' }

/**
 * The service, if this reader may use it. While an add-on is silent, a service nobody offers is
 * "could not be read", not "is not there" (D315). One whose feature is missing gets the very same
 * answer, or a silent add-on would tell which services there are.
 */
function findService({ offered, complete }: OfferedServices, id: string, reader: Reader): Found {
  const entry = offered.find((candidate) => candidate.service.id === id)
  if (entry !== undefined && mayUse(entry.service, reader)) return { status: 'found', entry }
  return { status: 'missing', reason: complete ? 'not-visible' : 'read-failed' }
}

function isSameQuestion(asked: SourceValueRef, answered: SourceValueRef): boolean {
  return (
    asked.item === answered.item &&
    asked.value === answered.value &&
    sameArgs(asked.args, answered.args)
  )
}

export function createServicesDoor(deps: ServicesDoorDeps): IServicesProvider {
  const { logger } = deps

  const resting = new RestingSources()

  async function offered(deadline: Deadline, locale?: Locale): Promise<OfferedServices> {
    return offeredServices(deps.sources(), { locale, deadline, resting, logger })
  }

  async function itemsOf(
    { addonId, provider, service }: OfferedService,
    reader: Reader,
    deadline: Deadline,
    locale?: Locale,
  ): Promise<SourceAnswer<ServiceSourceItems>> {
    if (service.item === undefined) return { status: 'ok', value: NO_ITEMS }
    const input = {
      service: service.id,
      forUserId: reader.userId,
      ...(locale === undefined ? {} : { locale }),
    }
    return askSource({
      addonId,
      verb: 'listItems',
      call: () => Promise.resolve(provider.listItems(input)),
      schema: ServiceSourceItemsSchema,
      timeoutMs: deadline.left(),
      logger,
    })
  }

  function mismatch(entry: OfferedService, what: string): void {
    logger.warn('services: an answer is not the one that was asked for and is thrown away', {
      meta: { addonId: entry.addonId, service: entry.service.id, what },
    })
  }

  /** One service's part of a batch, in the order of `refs`. */
  async function readValues(
    entry: OfferedService,
    refs: readonly ServiceValueRef[],
    reader: Reader,
    deadline: Deadline,
  ): Promise<readonly ServiceValueAnswer[]> {
    const { addonId, provider, service } = entry
    const items = await itemsOf(entry, reader, deadline)
    if (items.status !== 'ok') return refs.map(() => noValue('read-failed'))
    const judged = refs.map((ref, slot): Askable | ServiceReason => {
      const verdict = judgeItem(service, ref.item, items.value, reader)
      if (verdict !== 'visible') return verdict
      const declared = service.values.find((value) => value.id === ref.value)
      const args = ref.args ?? {}
      if (declared === undefined || !argsFit(declared.args, args)) return 'no-binding'
      return { slot, declared, ref: { item: ref.item ?? null, value: ref.value, args } }
    })
    const asks = judged.filter((verdict) => typeof verdict !== 'string')
    if (asks.length === 0) {
      return judged.map((verdict) => noValue(typeof verdict === 'string' ? verdict : 'read-failed'))
    }
    const answered = await askSource({
      addonId,
      verb: 'read',
      call: () =>
        Promise.resolve(
          provider.read({
            service: service.id,
            forUserId: reader.userId,
            refs: asks.map(({ ref }) => ref),
          }),
        ),
      schema: z.object({ answers: z.array(z.unknown()) }),
      timeoutMs: deadline.left(),
      logger,
    })
    const answers = answered.status === 'ok' ? answered.value.answers : []
    const bySlot = new Map(
      asks.map((ask, at) => [ask.slot, oneValue(entry, ask, answered.status, answers[at])]),
    )
    return judged.map((verdict, slot) =>
      typeof verdict === 'string' ? noValue(verdict) : (bySlot.get(slot) ?? noValue('read-failed')),
    )
  }

  function oneValue(
    entry: OfferedService,
    ask: Askable,
    status: 'ok' | 'failed',
    raw: unknown,
  ): ServiceValueAnswer {
    if (status === 'failed') return noValue('read-failed')
    const parsed = SourceValueAnswerSchema.safeParse(raw)
    const answered: SourceValueAnswer | null = parsed.success ? parsed.data : null
    const shown =
      answered !== null && isSameQuestion(ask.ref, answered.ref)
        ? valueAnswer(ask.declared, answered)
        : null
    if (shown !== null) return shown
    mismatch(entry, ask.ref.value)
    return noValue('read-failed')
  }

  async function read(
    refs: readonly ServiceValueRef[],
    reader: Reader,
  ): Promise<ServiceValueAnswer[]> {
    if (refs.length === 0) return []
    const deadline = startDeadline(SERVICE_READ_TIMEOUT_MS)
    const known = await offered(deadline)
    const slotted = refs.map((ref, slot) => ({ ref, slot }))
    const parts = await Promise.all(
      [...new Set(refs.map((ref) => ref.service))].map(async (id) => {
        const asked = slotted.filter(({ ref }) => ref.service === id)
        const found = findService(known, id, reader)
        const answers =
          found.status === 'missing'
            ? asked.map(() => noValue(found.reason))
            : await readValues(
                found.entry,
                asked.map(({ ref }) => ref),
                reader,
                deadline,
              )
        return asked.map(({ slot }, at): readonly [number, ServiceValueAnswer] => [
          slot,
          answers[at] ?? noValue('read-failed'),
        ])
      }),
    )
    const bySlot = new Map(parts.flat())
    return refs.map((_, slot) => bySlot.get(slot) ?? noValue('read-failed'))
  }

  async function rowsOf(
    entry: OfferedService,
    list: ServiceList,
    ref: ServiceListRef,
    reader: Reader,
    deadline: Deadline,
  ): Promise<ServiceListAnswer> {
    const { addonId, provider, service } = entry
    const limit = Math.min(ref.limit ?? list.max, list.max)
    const asked = { item: ref.item ?? null, list: list.id, args: ref.args ?? {}, limit }
    const answer = await askSource({
      addonId,
      verb: 'readList',
      call: () =>
        Promise.resolve(
          provider.readList({ service: service.id, forUserId: reader.userId, ref: asked }),
        ),
      schema: SourceListAnswerSchema,
      timeoutMs: deadline.left(),
      logger,
    })
    if (answer.status !== 'ok') return noRows('read-failed')
    const named = answer.value.ref
    if (named.item !== asked.item || named.list !== list.id || !sameArgs(named.args, asked.args)) {
      mismatch(entry, list.id)
      return noRows('read-failed')
    }
    const shown = listAnswer(list, limit, answer.value)
    if (shown.unreadable > 0 || shown.tooLarge > 0) {
      logger.warn('services: rows of a list are left out', {
        meta: {
          addonId,
          service: service.id,
          list: list.id,
          withoutKey: shown.unreadable,
          tooLarge: shown.tooLarge,
        },
      })
    }
    return shown.answer
  }

  async function readList(ref: ServiceListRef, reader: Reader): Promise<ServiceListAnswer> {
    const deadline = startDeadline(SERVICE_READ_TIMEOUT_MS)
    const found = findService(await offered(deadline), ref.service, reader)
    if (found.status === 'missing') return noRows(found.reason)
    const { service } = found.entry
    const items = await itemsOf(found.entry, reader, deadline)
    if (items.status !== 'ok') return noRows('read-failed')
    const verdict = judgeItem(service, ref.item, items.value, reader)
    if (verdict !== 'visible') return noRows(verdict)
    const list = service.lists?.find((candidate) => candidate.id === ref.list)
    if (list === undefined || !argsFit(list.args, ref.args ?? {})) return noRows('no-binding')
    return rowsOf(found.entry, list, ref, reader, deadline)
  }

  async function listItems(
    id: string,
    reader: Reader,
    locale: Locale | undefined,
  ): Promise<ServiceItemsAnswer> {
    const deadline = startDeadline(SERVICE_READ_TIMEOUT_MS)
    const found = findService(await offered(deadline), id, reader)
    if (found.status === 'missing') return { items: null, reason: found.reason }
    const items = await itemsOf(found.entry, reader, deadline, locale)
    if (items.status !== 'ok') return { items: null, reason: 'read-failed' }
    return { items: visibleItems(items.value, reader).map(shownItem) }
  }

  interface RunAsk {
    readonly service: string
    readonly item?: string | undefined
    readonly actionId: string
    readonly args: ServiceArgs
  }

  /** How a run went, and what of it may be written down: names the add-on declared, no input. */
  interface RunReport {
    readonly service: string | null
    readonly action: string | null
    readonly result: ServiceRunResult
  }

  async function attempt(ask: RunAsk, reader: Reader): Promise<RunReport> {
    const deadline = startDeadline(SERVICE_READ_TIMEOUT_MS)
    const found = findService(await offered(deadline), ask.service, reader)
    if (found.status === 'missing') {
      const reason = found.reason === 'read-failed' ? 'failed' : 'not-visible'
      return { service: null, action: null, result: { status: 'refused', reason } }
    }
    const { service } = found.entry
    const action = service.actions?.find((candidate) => candidate.id === ask.actionId)
    const report = (result: ServiceRunResult): RunReport => ({
      service: service.id,
      action: action?.id ?? null,
      result,
    })
    const items = await itemsOf(found.entry, reader, deadline)
    if (items.status !== 'ok') return report({ status: 'refused', reason: 'failed' })
    const verdict = judgeItem(service, ask.item, items.value, reader)
    if (verdict !== 'visible') return report({ status: 'refused', reason: verdict })
    if (action === undefined) return report({ status: 'refused', reason: 'no-binding' })
    if (!mayRun(action, isOwnItem(ask.item, items.value, reader), reader)) {
      return report({ status: 'refused', reason: 'not-allowed' })
    }
    if (!argsFit(action.args, ask.args)) {
      return report({ status: 'refused', reason: 'invalid-args' })
    }
    return report(await runOn(found.entry, action.id, ask, reader))
  }

  async function runOn(
    { addonId, provider, service }: OfferedService,
    actionId: string,
    ask: RunAsk,
    reader: Reader,
  ): Promise<ServiceRunResult> {
    const answer = await askSource({
      addonId,
      verb: 'run',
      call: () =>
        Promise.resolve(
          provider.run({
            service: service.id,
            forUserId: reader.userId,
            item: ask.item ?? null,
            actionId,
            args: ask.args,
          }),
        ),
      schema: ServiceRunAnswerSchema,
      timeoutMs: SERVICE_RUN_TIMEOUT_MS,
      logger,
    })
    if (answer.status !== 'ok') return { status: 'refused', reason: 'failed' }
    if (answer.value.status === 'done') return { status: 'done' }
    const { message } = answer.value
    return { status: 'refused', reason: 'refused', ...(message === undefined ? {} : { message }) }
  }

  /** Every attempt is in the log, the refused ones too: who, what, and how it ended. */
  async function run(ask: RunAsk, caller: CapCaller | undefined): Promise<ServiceRunResult> {
    const log = (service: string | null, action: string | null, outcome: string): void => {
      logger.info('services: an action was asked for', {
        meta: { by: caller?.userId ?? null, service, action, outcome },
      })
    }
    let reader: Reader
    try {
      reader = readerOf(caller)
      if (reader.account === null) throw forbiddenError('only a person runs an action')
    } catch (error) {
      log(null, null, 'forbidden')
      throw error
    }
    const { service, action, result } = await attempt(ask, reader)
    log(service, action, result.status === 'done' ? 'done' : result.reason)
    return result
  }

  /**
   * Judged as the house, whoever asks: a rule may name an item its owner added, and neither that
   * item nor who uses it is told to anybody here.
   */
  async function usage(id: string, item: string | undefined): Promise<ServiceUsageAnswer> {
    const deadline = startDeadline(SERVICE_READ_TIMEOUT_MS)
    const found = findService(await offered(deadline), id, THE_HOUSE)
    if (found.status === 'missing') return { uses: null, unread: [], reason: found.reason }
    const { service } = found.entry
    const items = await itemsOf(found.entry, THE_HOUSE, deadline)
    if (items.status !== 'ok') return { uses: null, unread: [], reason: 'read-failed' }
    // a removed item still counts: what names it is what is broken
    const isOfTheHouse = (named: string): boolean => {
      const verdict = judgeItem(service, named, items.value, THE_HOUSE)
      return verdict === 'visible' || verdict === 'item-removed'
    }
    if (item !== undefined && !isOfTheHouse(item)) {
      return { uses: null, unread: [], reason: 'not-visible' }
    }
    const mentions = await mentionsOfService({
      sources: deps.usage,
      service: id,
      timeoutMs: deadline.left(),
      logger,
    })
    return usageAnswer(mentions, (mention) =>
      item === undefined
        ? mention.item === null || isOfTheHouse(mention.item)
        : mention.item === item,
    )
  }

  return {
    describe: async ({ caller, locale }) => {
      const reader = readerOf(caller)
      const known = await offered(startDeadline(SERVICE_READ_TIMEOUT_MS), locale)
      return {
        services: known.offered
          .filter(({ service }) => mayUse(service, reader))
          .map(({ service }) =>
            describeService(service, (action) => couldRun(service, action, reader)),
          ),
        complete: known.complete,
        unavailable: reader.isAdministrator ? known.unavailable : [],
      }
    },
    listItems: async ({ caller, service, locale }) => listItems(service, readerOf(caller), locale),
    read: async ({ caller, refs }) => ({ answers: await read(refs, readerOf(caller)) }),
    readForOwner: async (input) => {
      const { caller, userId, refs } = input
      if (caller !== undefined || !isStampedAs(input, SERVICES_OWNER_READER)) {
        throw forbiddenError('only the notification centre reads for the owner of a rule')
      }
      const owner = (await deps.accounts()).find(({ id }) => id === userId)
      // an account that is gone or switched off reads nothing, like somebody else's item
      if (owner === undefined || owner.disabled) {
        return { answers: refs.map(() => noValue('not-visible')) }
      }
      return { answers: await read(refs, readerOfOwner(owner)) }
    },
    readList: async ({ caller, ref }) => readList(ref, readerOf(caller)),
    run: async ({ caller, service, item, actionId, args }) =>
      run({ service, item, actionId, args: args ?? {} }, caller),
    usage: async ({ service, item }) => usage(service, item),
  }
}
