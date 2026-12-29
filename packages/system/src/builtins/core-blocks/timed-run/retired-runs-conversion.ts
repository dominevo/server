/**
 * The two "Run for…" actions became one, "Turn on" with its "Turn off" option (D1315): what is
 * stored moves to it once, when the hub starts.
 *
 * The rewriting itself is pure and in `@dominevo/types` (`retired-timed-runs.ts`). Here is what it
 * is applied to and how it is written: the automations and the links (the recipe inside a block's
 * code, generated again), the actions, the schedulers and the templates. A second pass finds
 * nothing. A read that fails converts nothing of its kind (D49). Every write carries the revision
 * it was read at, so an edit that landed meanwhile is never written over.
 *
 * Code somebody wrote or edited by hand is NOT touched: a block of that kind that still names a
 * retired action is left as it is and named in the log.
 */
import {
  AutomationRecipeSchema,
  codeFingerprint,
  convertFountainRuns,
  convertRetiredRuns,
  errMsg,
  findRecipeLiteralJson,
  generateAutomationBlock,
  type IScopedLogger,
  instanceCodeHash,
  LINKED_TRIGGER_TEMPLATE_ID,
  namesRetiredRun,
  prepareRecipeUnits,
  type RecordKindHandle,
  type RecordRow,
  resolveCoreBlockEntry,
  type RetiredRunsConversion,
  type UnitResolver,
} from '@dominevo/types'
import type { z } from 'zod'
import { lostNamesReason } from '../lost-names-reason.js'
import {
  type ActionRowBody,
  type CoreBlockRowBody,
  coreBlocksRecordKinds,
  type SchedulerRowBody,
  type TemplateRowBody,
} from '../record-kinds.js'

type Convert = (value: unknown) => RetiredRunsConversion

/** The part of a block this conversion reads. */
export interface ConvertibleBlock {
  readonly name: string
  readonly code: string
  readonly files?: Readonly<Record<string, string>> | undefined
  readonly generatedHash?: string | undefined
}

export type BlockCodeConversion =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'converted'; readonly code: string; readonly link: boolean }
  /** It names a retired action and cannot be moved: the reason, for the log. */
  | { readonly kind: 'left'; readonly reason: string }

const UNCHANGED: BlockCodeConversion = { kind: 'unchanged' }
const HAND_WRITTEN = 'the code was written or edited by hand'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsedJson(json: string): unknown {
  try {
    const value: unknown = JSON.parse(json)
    return value
  } catch {
    return undefined
  }
}

/** The code of a block after `convert`, generated again from its recipe; never a hand edit's. */
export function convertBlockCode(
  block: ConvertibleBlock,
  convert: Convert,
  units: UnitResolver,
): BlockCodeConversion {
  const { name, code } = block
  const json = findRecipeLiteralJson(code)
  const raw = json === null ? undefined : parsedJson(json)
  if (!isRecord(raw)) {
    return namesRetiredRun(code) ? { kind: 'left', reason: HAND_WRITTEN } : UNCHANGED
  }
  const moved = convert(raw)
  if (moved.converted === 0 && moved.left === 0) return UNCHANGED
  if (moved.left > 0) return { kind: 'left', reason: 'its time cannot be carried over' }
  // the generator writes one file: a second one is somebody's own code
  if (block.files !== undefined && Object.keys(block.files).length > 1) {
    return { kind: 'left', reason: HAND_WRITTEN }
  }
  const recipe = AutomationRecipeSchema.safeParse(moved.value)
  if (!recipe.success) {
    const issue = recipe.error.issues[0]
    return {
      kind: 'left',
      reason: `it does not parse: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`,
    }
  }
  const prepared = prepareRecipeUnits(recipe.data, units)
  if (!prepared.ok) return { kind: 'left', reason: prepared.error }
  const next = generateAutomationBlock({ name, recipe: prepared.recipe })
  const template = raw['template']
  const stamp = instanceCodeHash(code)
  const untouched =
    block.generatedHash === codeFingerprint(code) ||
    (isRecord(template) && template['codeHash'] !== undefined && template['codeHash'] === stamp) ||
    instanceCodeHash(next) === stamp
  if (!untouched) return { kind: 'left', reason: HAND_WRITTEN }
  const lost = lostNamesReason({ name, code }, prepared.recipe)
  if (lost !== null) return { kind: 'left', reason: lost }
  return {
    kind: 'converted',
    code: next,
    link: prepared.recipe.template?.templateId === LINKED_TRIGGER_TEMPLATE_ID,
  }
}

/** Where the bodies are; the handles of `ctx.records`. */
export interface RetiredRunsStores {
  readonly blocks: RecordKindHandle<CoreBlockRowBody>
  readonly actions: RecordKindHandle<ActionRowBody>
  readonly schedulers: RecordKindHandle<SchedulerRowBody>
  readonly templates: RecordKindHandle<TemplateRowBody>
}

export interface RetiredRunsReport {
  readonly links: number
  readonly automations: number
  readonly actions: number
  readonly schedulers: number
  readonly templates: number
  /** Named a retired action and were left as they were. */
  readonly left: number
  /** False when a kind could not be read: nothing of it was converted, and it is to be tried again. */
  readonly complete: boolean
}

type StoreName = keyof RetiredRunsStores

/** Every row, or null when any page could not be read: a half-read kind converts nothing. */
async function allRows<T>(
  kind: RecordKindHandle<T>,
  which: StoreName,
  logger: IScopedLogger,
): Promise<readonly RecordRow<T>[] | null> {
  const rows: RecordRow<T>[] = []
  try {
    let cursor: string | undefined
    do {
      const page = await kind.query({ ...(cursor === undefined ? {} : { cursor }) })
      rows.push(...page.records)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return rows
  } catch (error: unknown) {
    logger.warn('timed turn-on: the stored rows could not be read, nothing of them was converted', {
      meta: { which, error: errMsg(error) },
    })
    return null
  }
}

interface Tally {
  converted: number
  left: number
  complete: boolean
}

function warnLeft(logger: IScopedLogger, which: StoreName, id: string, reason: string): void {
  logger.warn('timed turn-on: a retired "Run for" action was left as it was; pick it again', {
    meta: { which, id, reason },
  })
}

/** Convert the rows of a kind whose body holds the steps as they are (no code). */
async function convertRows<T>(
  kind: RecordKindHandle<T>,
  which: StoreName,
  schema: z.ZodType<T>,
  convert: Convert,
  now: () => number,
  logger: IScopedLogger,
): Promise<Tally> {
  const tally: Tally = { converted: 0, left: 0, complete: true }
  const rows = await allRows(kind, which, logger)
  if (rows === null) return { ...tally, complete: false }
  for (const row of rows) {
    const moved = convert(row.data)
    if (moved.left > 0) {
      tally.left += 1
      warnLeft(logger, which, row.id, 'its time cannot be carried over')
      continue
    }
    if (moved.converted === 0 || !isRecord(moved.value)) continue
    const before = moved.value['updatedAt']
    const parsed = schema.safeParse({
      ...moved.value,
      // a page open since before the upgrade holds the old stamp: its save is refused, not merged
      updatedAt: Math.max(now(), typeof before === 'number' ? before + 1 : 0),
    })
    if (!parsed.success) {
      tally.left += 1
      warnLeft(logger, which, row.id, parsed.error.issues[0]?.message ?? 'it does not parse')
      continue
    }
    try {
      await kind.put({ id: row.id, data: parsed.data }, { ifRev: row.rev })
      tally.converted += 1
    } catch (error: unknown) {
      tally.complete = false
      warnLeft(logger, which, row.id, errMsg(error))
    }
  }
  return tally
}

function storedBlockOf(raw: Readonly<Record<string, unknown>>): ConvertibleBlock | null {
  const { name, code, files, generatedHash } = raw
  if (typeof name !== 'string' || typeof code !== 'string') return null
  const texts = isRecord(files)
    ? Object.fromEntries(
        Object.entries(files).filter((f): f is [string, string] => typeof f[1] === 'string'),
      )
    : undefined
  return {
    name,
    code,
    ...(texts === undefined ? {} : { files: texts }),
    ...(typeof generatedHash === 'string' ? { generatedHash } : {}),
  }
}

async function convertBlocks(
  kind: RecordKindHandle<CoreBlockRowBody>,
  units: UnitResolver,
  now: () => number,
  logger: IScopedLogger,
): Promise<Tally & { links: number }> {
  const tally = { converted: 0, links: 0, left: 0, complete: true }
  const rows = await allRows(kind, 'blocks', logger)
  if (rows === null) return { ...tally, complete: false }
  for (const row of rows) {
    const raw = row.data.block
    const block = storedBlockOf(raw)
    if (block === null) continue
    const moved = convertBlockCode(block, convertRetiredRuns, units)
    if (moved.kind === 'unchanged') continue
    if (moved.kind === 'left') {
      tally.left += 1
      warnLeft(logger, 'blocks', row.id, moved.reason)
      continue
    }
    const updatedAt = Math.max(now(), row.data.updatedAt + 1)
    const entry = resolveCoreBlockEntry(typeof raw['entry'] === 'string' ? raw['entry'] : undefined)
    try {
      await kind.put(
        {
          id: row.id,
          data: {
            ...row.data,
            updatedAt,
            block: {
              ...raw,
              code: moved.code,
              ...(block.files === undefined ? {} : { files: { [entry]: moved.code } }),
              generatedHash: codeFingerprint(moved.code),
              updatedAt,
            },
          },
        },
        { ifRev: row.rev },
      )
      if (moved.link) tally.links += 1
      else tally.converted += 1
    } catch (error: unknown) {
      tally.complete = false
      warnLeft(logger, 'blocks', row.id, errMsg(error))
    }
  }
  return tally
}

export interface RetiredRunsDeps {
  readonly stores: RetiredRunsStores
  /** False once the block store is loaded: a row is not rewritten under what it holds in memory. */
  readonly withBlocks: boolean
  readonly units: UnitResolver
  readonly now: () => number
  readonly logger: IScopedLogger
}

/** The one pass, before anything reads what is stored. Never throws. */
export async function convertStoredRetiredRuns(deps: RetiredRunsDeps): Promise<RetiredRunsReport> {
  const { stores, units, now, logger } = deps
  const schemas = coreBlocksRecordKinds
  const blocks = deps.withBlocks
    ? await convertBlocks(stores.blocks, units, now, logger)
    : { converted: 0, links: 0, left: 0, complete: true }
  const rows = <T>(kind: RecordKindHandle<T>, which: StoreName, schema: z.ZodType<T>) =>
    convertRows(kind, which, schema, convertRetiredRuns, now, logger)
  const actions = await rows(stores.actions, 'actions', schemas.actions.schema)
  const schedulers = await rows(stores.schedulers, 'schedulers', schemas.schedulers.schema)
  const templates = await rows(stores.templates, 'templates', schemas.templates.schema)
  const all = [blocks, actions, schedulers, templates]
  const report: RetiredRunsReport = {
    links: blocks.links,
    automations: blocks.converted,
    actions: actions.converted,
    schedulers: schedulers.converted,
    templates: templates.converted,
    left: all.reduce((sum, t) => sum + t.left, 0),
    complete: all.every((t) => t.complete),
  }
  const moved = blocks.links + all.reduce((sum, t) => sum + t.converted, 0)
  if (moved > 0 || report.left > 0) {
    logger.info('timed turn-on: the "Run for" actions became "Turn on" with a time', {
      meta: { ...report },
    })
  }
  return report
}

/** A block as the live store lists it. */
export interface LiveBlock extends ConvertibleBlock {
  readonly id: string
  readonly updatedAt: number
}

export interface FountainRunsDeps {
  /** Every pet fountain; throws while the device registry does not answer. */
  readonly fountainIds: () => Promise<readonly number[]>
  readonly blocks: () => readonly LiveBlock[]
  /** The ordinary save of a generated block: refused when it changed since `readAt`. */
  readonly saveCode: (blockId: string, code: string, readAt: number) => Promise<void>
  readonly stores: Pick<RetiredRunsStores, 'actions' | 'schedulers'>
  readonly schedulersChanged: () => Promise<void>
  readonly units: UnitResolver
  readonly now: () => number
  readonly logger: IScopedLogger
}

/**
 * The runs of a pet fountain, once the registry can say which devices are one: they ran the pump,
 * which is the fountain's own action. They already run before this pass (the hub drives the pump
 * of a fountain either way); after it their editor offers the action they hold. Throws, having
 * changed nothing, when the registry does not answer.
 */
export async function convertStoredFountainRuns(deps: FountainRunsDeps): Promise<number> {
  const { units, now, logger, stores } = deps
  const fountains = new Set(await deps.fountainIds())
  if (fountains.size === 0) return 0
  const convert: Convert = (value) => convertFountainRuns(value, (id) => fountains.has(id))
  let converted = 0
  for (const block of deps.blocks()) {
    const moved = convertBlockCode(block, convert, units)
    if (moved.kind !== 'converted') continue
    try {
      await deps.saveCode(block.id, moved.code, block.updatedAt)
      converted += 1
    } catch (error: unknown) {
      warnLeft(logger, 'blocks', block.id, errMsg(error))
    }
  }
  const schemas = coreBlocksRecordKinds
  const actions = await convertRows(
    stores.actions,
    'actions',
    schemas.actions.schema,
    convert,
    now,
    logger,
  )
  const schedulers = await convertRows(
    stores.schedulers,
    'schedulers',
    schemas.schedulers.schema,
    convert,
    now,
    logger,
  )
  if (schedulers.converted > 0) await deps.schedulersChanged()
  converted += actions.converted + schedulers.converted
  if (converted > 0) {
    logger.info('timed turn-on: timed runs of pet fountains now name the pump', {
      meta: { converted },
    })
  }
  return converted
}
