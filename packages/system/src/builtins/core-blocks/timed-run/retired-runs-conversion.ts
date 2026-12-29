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
  RETIRED_RUN_REFUSAL,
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

/**
 * Why code cannot be saved, or null: its recipe still names a retired action. Only a page opened
 * before the upgrade writes one, and stored it would fail at its first event (D1315).
 */
export function retiredRunSaveRefusal(code: string): string | null {
  const json = namesRetiredRun(code) ? findRecipeLiteralJson(code) : null
  if (json === null) return null
  const { converted, left } = convertRetiredRuns(parsedJson(json))
  return converted + left > 0 ? RETIRED_RUN_REFUSAL : null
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
  /** False when the blocks could not be read, or one not written: to be tried again. */
  readonly blocksComplete: boolean
  /** The same for the actions, the schedulers and the templates. */
  readonly rowsComplete: boolean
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

/** What a pass says of the rows it could not move: each one once, however often a pass is tried. */
export class RetiredRunsVoice {
  private readonly said = new Set<string>()

  constructor(private readonly logger: IScopedLogger) {}

  /** It stays as it is for good: somebody has to pick the action again. */
  left(which: StoreName, id: string, reason: string): void {
    this.once('timed turn-on: a retired "Run for" action was left as it was; pick it again', {
      which,
      id,
      reason,
    })
  }

  /** It can be moved and the write did not land. */
  notWritten(which: StoreName, id: string, error: unknown): void {
    this.once('timed turn-on: a converted action could not be written; tried again shortly', {
      which,
      id,
      reason: errMsg(error),
    })
  }

  private once(message: string, meta: Readonly<Record<string, string>>): void {
    const key = `${message}:${meta['which']}:${meta['id']}`
    if (this.said.has(key)) return
    this.said.add(key)
    this.logger.warn(message, { meta })
  }
}

/** One row that breaks the rewriting is that row's problem, never the pass's (D1315). */
function convertBlockSafely(
  block: ConvertibleBlock,
  convert: Convert,
  units: UnitResolver,
): BlockCodeConversion {
  try {
    return convertBlockCode(block, convert, units)
  } catch (error: unknown) {
    return { kind: 'left', reason: `it could not be converted: ${errMsg(error)}` }
  }
}

type MovedBody<T> =
  | { readonly ok: true; readonly body: T }
  | { readonly ok: false; readonly reason: string }

/** The body of a row after `convert`; null when it names nothing retired. */
function movedBody<T>(
  data: T,
  schema: z.ZodType<T>,
  convert: Convert,
  now: () => number,
): MovedBody<T> | null {
  let moved: RetiredRunsConversion
  try {
    moved = convert(data)
  } catch (error: unknown) {
    return { ok: false, reason: `it could not be converted: ${errMsg(error)}` }
  }
  if (moved.left > 0) return { ok: false, reason: 'its time cannot be carried over' }
  if (moved.converted === 0 || !isRecord(moved.value)) return null
  const before = moved.value['updatedAt']
  const parsed = schema.safeParse({
    ...moved.value,
    // a page open since before the upgrade holds the old stamp: its save is refused, not merged
    updatedAt: Math.max(now(), typeof before === 'number' ? before + 1 : 0),
  })
  return parsed.success
    ? { ok: true, body: parsed.data }
    : { ok: false, reason: parsed.error.issues[0]?.message ?? 'it does not parse' }
}

/** Convert the rows of a kind whose body holds the steps as they are (no code). */
async function convertRows<T>(
  kind: RecordKindHandle<T>,
  which: StoreName,
  schema: z.ZodType<T>,
  convert: Convert,
  now: () => number,
  logger: IScopedLogger,
  voice: RetiredRunsVoice,
): Promise<Tally> {
  const tally: Tally = { converted: 0, left: 0, complete: true }
  const rows = await allRows(kind, which, logger)
  if (rows === null) return { ...tally, complete: false }
  for (const row of rows) {
    try {
      const next = movedBody(row.data, schema, convert, now)
      if (next === null) continue
      if (!next.ok) {
        tally.left += 1
        voice.left(which, row.id, next.reason)
        continue
      }
      await kind.put({ id: row.id, data: next.body }, { ifRev: row.rev })
      tally.converted += 1
    } catch (error: unknown) {
      tally.complete = false
      voice.notWritten(which, row.id, error)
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
  voice: RetiredRunsVoice,
): Promise<Tally & { links: number }> {
  const tally = { converted: 0, links: 0, left: 0, complete: true }
  const rows = await allRows(kind, 'blocks', logger)
  if (rows === null) return { ...tally, complete: false }
  for (const row of rows) {
    const raw = row.data.block
    const block = storedBlockOf(raw)
    if (block === null) continue
    const moved = convertBlockSafely(block, convertRetiredRuns, units)
    if (moved.kind === 'unchanged') continue
    if (moved.kind === 'left') {
      tally.left += 1
      voice.left('blocks', row.id, moved.reason)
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
      voice.notWritten('blocks', row.id, error)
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
  /** The one of this boot, so a pass that is tried again does not repeat itself. */
  readonly voice?: RetiredRunsVoice
}

/** The one pass, before anything reads what is stored. Never throws. */
export async function convertStoredRetiredRuns(deps: RetiredRunsDeps): Promise<RetiredRunsReport> {
  const { stores, units, now, logger } = deps
  const voice = deps.voice ?? new RetiredRunsVoice(logger)
  const schemas = coreBlocksRecordKinds
  const blocks = deps.withBlocks
    ? await convertBlocks(stores.blocks, units, now, logger, voice)
    : { converted: 0, links: 0, left: 0, complete: true }
  const rows = <T>(kind: RecordKindHandle<T>, which: StoreName, schema: z.ZodType<T>) =>
    convertRows(kind, which, schema, convertRetiredRuns, now, logger, voice)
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
    blocksComplete: blocks.complete,
    rowsComplete: [actions, schedulers, templates].every((t) => t.complete),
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

/** How a loaded block is rewritten: through the store that holds it, never under it. */
export interface LiveBlocksDeps {
  readonly blocks: () => readonly LiveBlock[]
  /** The ordinary save of a generated block: refused when it changed since `readAt`. */
  readonly saveCode: (blockId: string, code: string, readAt: number) => Promise<void>
  readonly units: UnitResolver
  readonly voice: RetiredRunsVoice
}

async function convertLiveBlocks(
  deps: LiveBlocksDeps,
  convert: Convert,
  sayLeft: boolean,
): Promise<Tally> {
  const { units, voice } = deps
  const tally: Tally = { converted: 0, left: 0, complete: true }
  for (const block of deps.blocks()) {
    const moved = convertBlockSafely(block, convert, units)
    if (moved.kind === 'unchanged') continue
    if (moved.kind === 'left') {
      tally.left += 1
      if (sayLeft) voice.left('blocks', block.id, moved.reason)
      continue
    }
    try {
      await deps.saveCode(block.id, moved.code, block.updatedAt)
      tally.converted += 1
    } catch (error: unknown) {
      tally.complete = false
      voice.notWritten('blocks', block.id, error)
    }
  }
  return tally
}

/**
 * The retired runs of the blocks the store ALREADY loaded: their rows could not be read or written
 * before the load, and the load then worked. False when one is still to be tried again.
 */
export async function convertLiveRetiredRuns(
  deps: LiveBlocksDeps & { readonly logger: IScopedLogger },
): Promise<boolean> {
  const tally = await convertLiveBlocks(deps, convertRetiredRuns, true)
  if (tally.converted > 0) {
    deps.logger.info('timed turn-on: loaded automations moved to "Turn on" with a time', {
      meta: { converted: tally.converted, left: tally.left },
    })
  }
  return tally.complete
}

export interface FountainRunsDeps extends LiveBlocksDeps {
  /** Every pet fountain; throws while the device registry does not answer. */
  readonly fountainIds: () => Promise<readonly number[]>
  readonly stores: Pick<RetiredRunsStores, 'actions' | 'schedulers'>
  readonly schedulersChanged: () => Promise<void>
  readonly now: () => number
  readonly logger: IScopedLogger
}

/**
 * The runs of a pet fountain, once the registry can say which devices are one: they ran the pump,
 * which is the fountain's own action. They already run before this pass (the hub drives the pump
 * of a fountain either way); after it their editor offers the action they hold. Throws, having
 * changed nothing, when the registry does not answer. False when a write is to be tried again.
 */
export async function convertStoredFountainRuns(deps: FountainRunsDeps): Promise<boolean> {
  const { now, logger, stores, voice } = deps
  const fountains = new Set(await deps.fountainIds())
  if (fountains.size === 0) return true
  const convert: Convert = (value) => convertFountainRuns(value, (id) => fountains.has(id))
  const schemas = coreBlocksRecordKinds
  const blocks = await convertLiveBlocks(deps, convert, false)
  const rows = <T>(kind: RecordKindHandle<T>, which: StoreName, schema: z.ZodType<T>) =>
    convertRows(kind, which, schema, convert, now, logger, voice)
  const actions = await rows(stores.actions, 'actions', schemas.actions.schema)
  const schedulers = await rows(stores.schedulers, 'schedulers', schemas.schedulers.schema)
  if (schedulers.converted > 0) await deps.schedulersChanged()
  const all = [blocks, actions, schedulers]
  const converted = all.reduce((sum, t) => sum + t.converted, 0)
  if (converted > 0) {
    logger.info('timed turn-on: timed runs of pet fountains now name the pump', {
      meta: { converted },
    })
  }
  return all.every((t) => t.complete)
}
