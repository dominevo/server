/**
 * core-blocks' `device-removal-hook` (D865, #706): a deleted device takes with
 * it the blocks that only existed for it.
 *
 * - A composition that OWNS the device (its composed device) is retired through
 *   the same path an operator delete takes (`removeBlock` → `retireComposition`).
 *   The tombstone carries no stableId, so the owner is found in an index of
 *   `deviceId → block id` fed ONLY by positive reads of the composer's devices
 *   (never by absence from a list, D865).
 * - A `builtin:linked-trigger` block REFERENCES devices (its target and its
 *   sources, stored in the template values). A reference to the deleted device is
 *   dropped; a block left with nothing to act on (its target is gone, or no
 *   source remains) is deleted; a block that still has live references is
 *   regenerated without the dead one and never deleted.
 *
 * Idempotent: a second run finds nothing referencing the device.
 */
import {
  ALL_CAPABILITY_DEFINITIONS,
  type AutomationRecipe,
  builtinAutomationTemplate,
  COMPOSED_DEVICE_STABLE_ID_PREFIX,
  COMPOSER_ADDON_ID,
  CORE_BLOCKS_ADDON_ID,
  type Composition,
  type CompositionSourceRef,
  type CoreBlock,
  capUnitResolver,
  compositionSourceKey,
  coreBlockComposition,
  type DeviceDataEntry,
  type DeviceReference,
  type DeviceRemovedInput,
  type DeviceRemovedResult,
  type DeviceRepointedReference,
  type DeviceRepointInput,
  type DeviceRepointResult,
  type DeviceUseResult,
  generateAutomationBlock,
  type IDeviceRemovalHookProvider,
  type IScopedLogger,
  LINKED_TRIGGER_TARGET_INPUT,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerSource,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  linkedTriggerParamsOf,
  linkedTriggerValues,
  prepareRecipeUnits,
  type RecordKindHandle,
  type TemplateInputValues,
  readRecipeLiteral,
  reexpandAutomationInstance,
  leavesTarget,
  repointSelector,
  type RepointSelector,
  selectionEcho,
  type UnitResolver,
} from '@dominevo/types'
import type { ActionsStore } from './actions-store.js'
import { isGeneratedCode } from './automation-template-instances.js'
import type { ComposedDeviceRowBody } from './record-kinds.js'
import type { PostFoldTarget } from './composition-api.js'
import { compositionRepointFate } from './repoint-references.js'
import {
  type RecipeBlockRead,
  recipeDeviceIds,
  recipeBlocks,
  recipeNamesDevice,
  recipeRepointed,
  recipeWithoutDevice,
  type TemplatePayloadOf,
} from './recipe-device-refs.js'
import { schedulerWithoutDevice } from './scheduler/scheduler-devices.js'
import type { SchedulerDevices } from './scheduler/scheduler-devices.js'

/** One composer device as a slim listing answers it. */
export interface ComposedDeviceRow {
  readonly id: number
  readonly stableId: string
}

/**
 * `deviceId → composition block id`, grown ONLY from reads that SAW the device
 * (never from absence, D865) and durable, so a tombstone resolves its owner
 * after any restart.
 */
export interface ComposedDeviceStore {
  learn(rows: readonly ComposedDeviceRow[]): Promise<void>
  blockOf(deviceId: number): Promise<string | null>
  forget(deviceId: number): Promise<void>
  entries(): Promise<readonly (readonly [number, string])[]>
}

function blockIdOfStable(stableId: string): string | null {
  return stableId.startsWith(COMPOSED_DEVICE_STABLE_ID_PREFIX)
    ? stableId.slice(COMPOSED_DEVICE_STABLE_ID_PREFIX.length)
    : null
}

/** The mapping in memory only — for specs; production uses {@link recordsComposedDevices}. */
export function memoryComposedDevices(
  byDevice: Map<number, string> = new Map(),
): ComposedDeviceStore {
  return {
    learn: async (rows) => {
      for (const row of rows) {
        const blockId = blockIdOfStable(row.stableId)
        if (blockId !== null) byDevice.set(row.id, blockId)
      }
    },
    blockOf: async (deviceId) => byDevice.get(deviceId) ?? null,
    forget: async (deviceId) => {
      byDevice.delete(deviceId)
    },
    entries: async () => [...byDevice],
  }
}

/** The mapping in core-blocks' own record kind. */
export function recordsComposedDevices(
  kind: RecordKindHandle<ComposedDeviceRowBody>,
): ComposedDeviceStore {
  return {
    learn: async (rows) => {
      for (const row of rows) {
        const blockId = blockIdOfStable(row.stableId)
        if (blockId === null) continue
        const known = await kind.get(String(row.id))
        if (known?.data.blockId !== blockId) {
          await kind.put({ id: String(row.id), data: { blockId } })
        }
      }
    },
    blockOf: async (deviceId) => (await kind.get(String(deviceId)))?.data.blockId ?? null,
    forget: async (deviceId) => {
      await kind.delete(String(deviceId))
    },
    entries: async () => {
      const out: (readonly [number, string])[] = []
      let cursor: string | undefined
      do {
        const page = await kind.query({
          ...(cursor === undefined ? {} : { cursor }),
        })
        for (const row of page.records) out.push([Number(row.id), row.data.blockId])
        cursor = page.nextCursor ?? undefined
      } while (cursor !== undefined)
      return out
    },
  }
}

export interface CoreBlocksRemovalDeps {
  readonly blocks: () => readonly CoreBlock[]
  readonly composed: ComposedDeviceStore
  /** The operator's delete path: records, claims, `retireComposition`. */
  readonly removeBlock: (blockId: string, existing: CoreBlock) => Promise<void>
  /** Release a retired composition's claims when its block is already gone (a delete that failed half way). */
  readonly retireClaims: (blockId: string) => Promise<void>
  /** The ordinary block update: compile gate, store, converge. */
  readonly saveCode: (blockId: string, code: string) => Promise<void>
  /** A device's stable identity (compositions name devices by it); null when its row is gone. Throws when unreadable. */
  readonly refOfDevice: (deviceId: number) => Promise<CompositionSourceRef | null>
  /** One composition write, judged by the composition API (stamp checked, claims checked). */
  readonly rewriteComposition: (
    block: CoreBlock,
    composition: Composition,
    postFold: PostFoldTarget | undefined,
  ) => Promise<void>
  /** The judgement `rewriteComposition` would make, without writing (the dry run). Throws the refusal. */
  readonly checkComposition: (
    block: CoreBlock,
    composition: Composition,
    postFold: PostFoldTarget | undefined,
    /** Compositions that leave the target before the write (`targetWithout`): not judged against. */
    leaving: ReadonlySet<string>,
  ) => Promise<void>
  /** The internal actions and the camera links. */
  readonly actions: Pick<ActionsStore, 'repointStepDevices' | 'repointLinks'>
  /** The schedulers: the same walker of device references, written through the scheduler store. */
  readonly schedulers: SchedulerDevices
  /** The payload a template instance was made from (built in or stored); null when it is gone. */
  readonly templatePayload: TemplatePayloadOf
  readonly logger: IScopedLogger
  readonly units?: UnitResolver
}

export interface LinkedRefs {
  readonly block: CoreBlock
  readonly recipe: AutomationRecipe
  readonly targetId: unknown
  readonly sources: readonly LinkedTriggerSource[] | null
}

function sourceDeviceIds(source: LinkedTriggerSource): readonly number[] {
  return source.kind === 'detection' ? source.deviceIds : [source.deviceId]
}

/** The source without the dead device; null when nothing of it remains. */
function withoutDevice(source: LinkedTriggerSource, deviceId: number): LinkedTriggerSource | null {
  if (source.kind !== 'detection') return source.deviceId === deviceId ? null : source
  const ids = source.deviceIds.filter((id) => id !== deviceId)
  return ids.length === 0 ? null : { ...source, deviceIds: ids }
}

/** The source with `from` replaced by `to`; a detection list keeps one entry per device. */
function withDeviceReplaced(
  source: LinkedTriggerSource,
  from: number,
  to: number,
): LinkedTriggerSource {
  if (source.kind !== 'detection')
    return source.deviceId === from ? { ...source, deviceId: to } : source
  return {
    ...source,
    deviceIds: [...new Set(source.deviceIds.map((id) => (id === from ? to : id)))],
  }
}

/** What re-pointing `from` onto `to` does to one linked trigger. */
export type TriggerRepointFate =
  | { readonly kind: 'untouched' }
  | { readonly kind: 'hand-edited' }
  | { readonly kind: 'unreadable' }
  | {
      readonly kind: 'rewrite'
      readonly target: number
      readonly sources: readonly LinkedTriggerSource[]
    }

export function triggerRepointFate(ref: LinkedRefs, from: number, to: number): TriggerRepointFate {
  const targetMoves = ref.targetId === from
  const referencesSource =
    ref.sources !== null && ref.sources.some((s) => sourceDeviceIds(s).includes(from))
  if (!targetMoves && !referencesSource && ref.sources !== null) return { kind: 'untouched' }
  if (ref.sources === null) return { kind: 'unreadable' }
  if (!isGeneratedCode(ref.block.code, ref.recipe)) return { kind: 'hand-edited' }
  return {
    kind: 'rewrite',
    target: targetMoves ? to : Number(ref.targetId),
    sources: ref.sources.map((s) => withDeviceReplaced(s, from, to)),
  }
}

/**
 * A linked trigger's stored values, read in the shape they were written in: the
 * generic form (any vocabulary action with its args: a remote's button press) or
 * the plain on / off / toggle form earlier releases wrote. Null only when neither
 * reads (an action or a source kind this release does not know): the one case in
 * which "does it name this device" is genuinely unknown.
 */
export type LinkedTriggerRead =
  | {
      readonly form: 'action'
      readonly params: NonNullable<ReturnType<typeof linkedTriggerActionParamsOf>>
    }
  | {
      readonly form: 'plain'
      readonly params: NonNullable<ReturnType<typeof linkedTriggerParamsOf>>
    }

export function readLinkedTrigger(values: TemplateInputValues): LinkedTriggerRead | null {
  const generic = linkedTriggerActionParamsOf(values)
  if (generic !== null) return { form: 'action', params: generic }
  const plain = linkedTriggerParamsOf(values)
  return plain === null ? null : { form: 'plain', params: plain }
}

function linkedTriggers(blocks: readonly CoreBlock[]): readonly LinkedRefs[] {
  return blocks.flatMap((block) => {
    const read = readRecipeLiteral(block.code)
    if (read.status !== 'recipe') return []
    const link = read.recipe.template
    if (link === undefined || link.templateId !== LINKED_TRIGGER_TEMPLATE_ID) return []
    const parsed = readLinkedTrigger(link.values)
    return [
      {
        block,
        recipe: read.recipe,
        targetId: link.values[LINKED_TRIGGER_TARGET_INPUT],
        sources: parsed === null ? null : parsed.params.sources,
      },
    ]
  })
}

/** What deleting `deviceId` does to one linked trigger — the one classification the removal and the "what uses it" read share. */
export type TriggerFate =
  | { readonly kind: 'untouched' }
  | { readonly kind: 'hand-edited' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'delete'; readonly reason: 'target-deleted' | 'last-source-deleted' }
  | { readonly kind: 'rewrite'; readonly kept: readonly LinkedTriggerSource[] }

export function triggerFate(ref: LinkedRefs, deviceId: number): TriggerFate {
  const targetGone = ref.targetId === deviceId
  const kept =
    ref.sources === null
      ? null
      : ref.sources.flatMap((s) => {
          const left = withoutDevice(s, deviceId)
          return left === null ? [] : [left]
        })
  const referencesSource =
    ref.sources !== null && ref.sources.some((s) => sourceDeviceIds(s).includes(deviceId))
  if (!targetGone && !referencesSource) return { kind: 'untouched' }
  if (!isGeneratedCode(ref.block.code, ref.recipe)) return { kind: 'hand-edited' }
  if (targetGone) return { kind: 'delete', reason: 'target-deleted' }
  if (kept !== null && kept.length === 0) return { kind: 'delete', reason: 'last-source-deleted' }
  if (kept === null) return { kind: 'unreadable' }
  return { kind: 'rewrite', kept }
}

/**
 * A thing the deletion trims says `rewritten`; whatever of it still names the device
 * (a trigger, a condition, a hand-edited block) stays and says `kept`. Both when both hold.
 */
function trimmedAndKept(
  base: Omit<DeviceReference, 'effect'>,
  trimmed: boolean,
  stillNames: boolean,
): DeviceReference[] {
  return [
    ...(trimmed ? [{ ...base, effect: 'rewritten' as const }] : []),
    ...(stillNames ? [{ ...base, effect: 'kept' as const }] : []),
  ]
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The customization already pinned to the device `rewritten` would pin
 * `block` to — null when it keeps its target or the new one is free.
 */
function secondCustomizationOf(
  blocks: readonly CoreBlock[],
  block: CoreBlock,
  rewritten: Composition,
): CoreBlock | null {
  const before = coreBlockComposition(block)
  if (before === null || before.target.kind !== 'existing' || rewritten.target.kind !== 'existing')
    return null
  const key = compositionSourceKey(rewritten.target.device)
  if (key === compositionSourceKey(before.target.device)) return null
  return (
    blocks.find((candidate) => {
      if (candidate.id === block.id) return false
      const composition = coreBlockComposition(candidate)
      return (
        composition !== null &&
        composition.target.kind === 'existing' &&
        compositionSourceKey(composition.target.device) === key
      )
    }) ?? null
  )
}

/** The compositions (and the Customize links stored inside them) naming `from`. */
async function repointCompositions(
  deps: CoreBlocksRemovalDeps,
  input: DeviceRepointInput,
  selects: RepointSelector,
  out: DeviceRepointedReference[],
): Promise<void> {
  const { fromDeviceId: from, toDeviceId: to, dryRun, targetBecomes } = input
  const fromRef = await deps.refOfDevice(from)
  if (fromRef === null)
    throw new Error(`device ${from} has no identity row to match compositions by`)
  // A dry run may name a target that is created later (planning#1462): its identity is known, its row is not.
  const future = dryRun ? input.targetIdentity : undefined
  const toRef = future ?? (await deps.refOfDevice(to))
  if (toRef === null)
    throw new Error(`device ${to} has no identity row to re-point compositions to`)
  const leaves = leavesTarget(input)
  const compositionRef = (block: CoreBlock) => ({
    kind: 'composition' as const,
    owner: CORE_BLOCKS_ADDON_ID,
    refId: block.id,
  })
  const leaving = new Set(
    deps
      .blocks()
      .filter((block) => leaves(compositionRef(block)))
      .map((block) => block.id),
  )
  const postFold: PostFoldTarget | undefined =
    targetBecomes === undefined
      ? undefined
      : {
          type: targetBecomes,
          folded: fromRef,
          into: toRef,
          ...(input.targetWithout === undefined ? {} : { replaces: true }),
        }
  const ownedId = await deps.composed.blockOf(from)
  for (const block of deps.blocks()) {
    const composition = coreBlockComposition(block)
    if (composition === null || block.id === ownedId) continue
    const fate = compositionRepointFate(composition, fromRef, toRef)
    if (fate.kind === 'untouched') continue
    const base = { ...compositionRef(block), label: block.name }
    if (!selects(base)) continue
    if (fate.kind === 'hand-written' || fate.kind === 'unreadable') {
      const detail =
        fate.kind === 'hand-written'
          ? 'the composition carries hand-written code: re-point it yourself'
          : fate.reason
      deps.logger.warn('core-blocks: a composition was not re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: block.id, to, reason: fate.kind },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail })
      continue
    }
    const taken = secondCustomizationOf(
      deps.blocks().filter((candidate) => !leaving.has(candidate.id)),
      block,
      fate.composition,
    )
    if (taken !== null) {
      const detail = `device ${to} already has the customization "${taken.id}"; "${block.id}" customizes device ${from} and was not moved — delete one of them`
      deps.logger.warn('core-blocks: a customization was not re-pointed, the target has one', {
        tags: { deviceId: from },
        meta: { blockId: block.id, otherBlockId: taken.id, to },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail })
      continue
    }
    try {
      if (dryRun) {
        // The device created later takes the form its parent has now, so the composition is judged as it stands.
        if (future === undefined) {
          await deps.checkComposition(block, fate.composition, postFold, leaving)
        } else await deps.checkComposition(block, composition, undefined, leaving)
        out.push({ ...base, outcome: 'would-repoint', detail: `device ${from} becomes ${to}` })
        continue
      }
      await deps.rewriteComposition(block, fate.composition, postFold)
      deps.logger.info('core-blocks: a composition was re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: block.id, to },
      })
      out.push({ ...base, outcome: 'repointed', detail: `device ${from} became ${to}` })
    } catch (error: unknown) {
      deps.logger.warn('core-blocks: a composition could not be re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: block.id, to, error: errorText(error) },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail: errorText(error) })
    }
  }
}

/** The internal actions whose steps name `from`, and the camera's own action links. */
async function repointActions(
  deps: CoreBlocksRemovalDeps,
  input: DeviceRepointInput,
  selects: RepointSelector,
  out: DeviceRepointedReference[],
): Promise<void> {
  const { fromDeviceId: from, toDeviceId: to, dryRun } = input
  const owner = CORE_BLOCKS_ADDON_ID
  const selectsAction = (refId: string): boolean => selects({ owner, kind: 'action', refId })
  for (const action of await deps.actions.repointStepDevices(from, to, dryRun, selectsAction)) {
    if (action.outcome === 'unreadable' || action.outcome === 'changed-meanwhile') {
      deps.logger.warn('core-blocks: an action was not re-pointed', {
        tags: { deviceId: from },
        meta: { actionId: action.actionId, to, reason: action.detail },
      })
    }
    out.push({
      kind: 'action',
      owner,
      refId: action.actionId,
      label: action.name,
      outcome:
        action.outcome === 'unreadable' || action.outcome === 'changed-meanwhile'
          ? 'cannot-repoint'
          : action.outcome,
      detail: action.detail,
    })
  }
  const base = {
    kind: 'action' as const,
    owner,
    refId: `links:${from}`,
    label: 'the actions linked to the device',
  }
  if (!selects(base)) return
  try {
    const links = await deps.actions.repointLinks(from, to, dryRun, input.only !== undefined)
    if (links !== null) {
      out.push({
        ...base,
        outcome: links.outcome,
        detail: `${links.moved} linked action(s) moved to device ${to}`,
      })
    }
  } catch (error: unknown) {
    deps.logger.warn('core-blocks: the action links could not be moved', {
      tags: { deviceId: from },
      meta: { to, error: errorText(error) },
    })
    out.push({ ...base, outcome: 'cannot-repoint', detail: errorText(error) })
  }
}

type RecipeFound = { readonly read: RecipeBlockRead }

interface RecipesNaming {
  readonly found: readonly RecipeFound[]
  /** Blocks that MAY name the device and could not be judged (template unreadable, code unclear): never "no". */
  readonly unknown: readonly { readonly read: RecipeBlockRead; readonly detail: string }[]
}

const UNKNOWN_TEMPLATE_DETAIL =
  'made from a template that could not be read, so it may name this device: nothing was changed, it is judged again on the next attempt'

/**
 * The recipe automations and code blocks that name the device. A template that cannot be read is
 * reported in `unknown` (and logged with the device tag), never counted as "does not name it". A
 * template store that is not ready throws: the caller fails and is retried.
 */
async function recipesNaming(
  deps: CoreBlocksRemovalDeps,
  deviceId: number,
): Promise<RecipesNaming> {
  const found: RecipeFound[] = []
  const unknown: { read: RecipeBlockRead; detail: string }[] = []
  for (const read of recipeBlocks(deps.blocks())) {
    const names = await recipeNamesDevice(read, deviceId, deps.templatePayload)
    if (names === 'unknown') {
      deps.logger.warn(
        'core-blocks: an automation made from an unreadable template may name a device and was not judged',
        { tags: { deviceId }, meta: { blockId: read.block.id } },
      )
      unknown.push({ read, detail: UNKNOWN_TEMPLATE_DETAIL })
      continue
    }
    if (typeof names === 'object') {
      deps.logger.warn('core-blocks: hand-written code may name a device and was not judged', {
        tags: { deviceId },
        meta: { blockId: read.block.id, reason: names.unclear },
      })
      unknown.push({
        read,
        detail: `hand-written code may name this device (${names.unclear}): check it yourself`,
      })
      continue
    }
    if (names) found.push({ read })
  }
  return { found, unknown }
}

/** The recipe automations of the fold: one reference per block that names `from`. */
async function repointRecipes(
  deps: CoreBlocksRemovalDeps,
  units: UnitResolver,
  input: DeviceRepointInput,
  selects: RepointSelector,
  out: DeviceRepointedReference[],
): Promise<void> {
  const { fromDeviceId: from, toDeviceId: to, dryRun } = input
  const selectsBlock = (refId: string): boolean =>
    selects({ owner: CORE_BLOCKS_ADDON_ID, kind: 'automation', refId })
  const naming = await recipesNaming(deps, from)
  for (const { read, detail } of naming.unknown) {
    if (!selectsBlock(read.block.id)) continue
    out.push({
      kind: 'automation',
      owner: CORE_BLOCKS_ADDON_ID,
      refId: read.block.id,
      label: read.block.name,
      outcome: 'cannot-repoint',
      detail,
    })
  }
  for (const { read } of naming.found) {
    if (!selectsBlock(read.block.id)) continue
    const base = {
      kind: 'automation' as const,
      owner: CORE_BLOCKS_ADDON_ID,
      refId: read.block.id,
      label: read.block.name,
    }
    if (read.kind === 'code') {
      const detail = 'hand-written code names this device: re-point it yourself'
      deps.logger.warn('core-blocks: a code block was not re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: read.block.id, to, reason: 'hand-written' },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail })
      continue
    }
    const plan = await recipeRepointed(read, from, to, deps.templatePayload, units)
    if (plan.kind === 'cannot') {
      deps.logger.warn('core-blocks: an automation was not re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: read.block.id, to, reason: plan.why, detail: plan.detail },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail: plan.detail })
      continue
    }
    if (dryRun) {
      out.push({ ...base, outcome: 'would-repoint', detail: `device ${from} becomes ${to}` })
      continue
    }
    try {
      await deps.saveCode(read.block.id, plan.code)
      deps.logger.info('core-blocks: an automation was re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: read.block.id, to },
      })
      out.push({ ...base, outcome: 'repointed', detail: `device ${from} became ${to}` })
    } catch (error: unknown) {
      deps.logger.warn('core-blocks: an automation could not be re-pointed', {
        tags: { deviceId: from },
        meta: { blockId: read.block.id, to, error: errorText(error) },
      })
      out.push({ ...base, outcome: 'cannot-repoint', detail: errorText(error) })
    }
  }
}

/** The schedulers of the fold. */
async function repointSchedulers(
  deps: CoreBlocksRemovalDeps,
  input: DeviceRepointInput,
  selects: RepointSelector,
  out: DeviceRepointedReference[],
): Promise<void> {
  const { fromDeviceId: from, toDeviceId: to, dryRun } = input
  const changes = await deps.schedulers.repoint(from, to, dryRun, (refId) =>
    selects({ owner: CORE_BLOCKS_ADDON_ID, kind: 'scheduler', refId }),
  )
  for (const change of changes) {
    out.push({
      kind: 'scheduler',
      owner: CORE_BLOCKS_ADDON_ID,
      refId: change.schedulerId,
      label: change.name,
      outcome:
        change.outcome === 'unreadable' || change.outcome === 'changed-meanwhile'
          ? 'cannot-repoint'
          : change.outcome,
      detail: change.detail,
    })
  }
}

export function createCoreBlocksRemovalHook(
  deps: CoreBlocksRemovalDeps,
): IDeviceRemovalHookProvider {
  const units = deps.units ?? capUnitResolver(ALL_CAPABILITY_DEFINITIONS)

  const rewrite = async (
    ref: LinkedRefs,
    sources: readonly LinkedTriggerSource[],
    target?: number,
  ): Promise<void> => {
    const link = ref.recipe.template
    const read = link === undefined ? null : readLinkedTrigger(link.values)
    const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload ?? null
    if (link === undefined || read === null || payload === null) {
      throw new Error('the linked trigger cannot be read back')
    }
    const moved = {
      sources: [...sources],
      ...(target === undefined ? {} : { targetDeviceId: target }),
    }
    const values =
      read.form === 'action'
        ? linkedTriggerActionValues({ ...read.params, ...moved })
        : linkedTriggerValues({ ...read.params, ...moved })
    const next = reexpandAutomationInstance(payload, {
      ...ref.recipe,
      template: { ...link, values },
    })
    const prepared = prepareRecipeUnits(next.recipe, units)
    if (!prepared.ok) throw new Error(prepared.error)
    await deps.saveCode(
      ref.block.id,
      generateAutomationBlock({
        name: ref.block.name,
        recipe: prepared.recipe,
      }),
    )
  }

  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const { deviceId } = input
      let compositions = 0
      let automationsDeleted = 0
      let automationsUnlinked = 0

      let unresolved = false
      const ownedId = await deps.composed.blockOf(deviceId)
      if (ownedId !== null) {
        const owned = deps.blocks().find((b) => b.id === ownedId) ?? null
        try {
          if (owned !== null) {
            await deps.removeBlock(owned.id, owned)
            compositions += 1
          } else {
            // Gone from the store already (an operator delete, or a delete that failed
            // half way): the claims are released again, idempotently.
            await deps.retireClaims(ownedId)
          }
        } catch (error: unknown) {
          deps.logger.warn(
            "core-blocks: a deleted device's composition was not fully retired — kept for the retry",
            {
              tags: { deviceId },
              meta: { blockId: ownedId, error: errorText(error) },
            },
          )
          throw error
        }
        deps.logger.info('core-blocks: retired the composition of a deleted device', {
          tags: { deviceId },
          meta: { blockId: ownedId },
        })
        await deps.composed.forget(deviceId)
      } else if (input.providerAddonId === COMPOSER_ADDON_ID) {
        unresolved = true
        deps.logger.warn(
          'core-blocks: a composed device was deleted but no composition is known for it — retried on the next pass',
          { tags: { deviceId } },
        )
      }

      for (const ref of linkedTriggers(deps.blocks())) {
        const blockId = ref.block.id
        const fate = triggerFate(ref, deviceId)
        if (fate.kind === 'untouched') continue
        if (fate.kind === 'hand-edited') {
          deps.logger.warn(
            'core-blocks: a trigger still names a deleted device and was left as it is (hand-edited)',
            { tags: { deviceId }, meta: { blockId } },
          )
          continue
        }
        if (fate.kind === 'delete') {
          await deps.removeBlock(blockId, ref.block)
          automationsDeleted += 1
          deps.logger.info('core-blocks: deleted a trigger with nothing left to act on', {
            tags: { deviceId },
            meta: { blockId, reason: fate.reason },
          })
          continue
        }
        if (fate.kind === 'unreadable') {
          deps.logger.warn(
            'core-blocks: a trigger still lists a deleted device and was left as it is (unreadable)',
            { tags: { deviceId }, meta: { blockId } },
          )
          continue
        }
        try {
          await rewrite(ref, fate.kept)
          automationsUnlinked += 1
          deps.logger.info('core-blocks: unlinked a deleted device from a trigger', {
            tags: { deviceId },
            meta: { blockId, remainingSources: fate.kept.length },
          })
        } catch (error: unknown) {
          deps.logger.warn('core-blocks: a trigger could not be unlinked from a deleted device', {
            tags: { deviceId },
            meta: { blockId, error: errorText(error) },
          })
          throw error
        }
      }
      // Schedulers and recipe automations: the device leaves the command targets that name it. A
      // trigger or condition that names it is kept (removing it would change when the rule runs)
      // and logged, so the editor can mark it missing.
      let schedulersTrimmed = 0
      let schedulersSwitchedOff = 0
      for (const dropped of await deps.schedulers.drop(deviceId)) {
        if (dropped.written) schedulersTrimmed += 1
        if (dropped.written && dropped.switchedOff) schedulersSwitchedOff += 1
      }
      let recipesTrimmed = 0
      const naming = await recipesNaming(deps, deviceId)
      for (const { read } of naming.found) {
        const blockId = read.block.id
        if (read.kind === 'code') {
          deps.logger.warn(
            'core-blocks: hand-written code still names a deleted device and was left as it is',
            { tags: { deviceId }, meta: { blockId } },
          )
          continue
        }
        const plan = recipeWithoutDevice(read, deviceId, units)
        if (plan.kind === 'untouched') continue
        if (plan.kind === 'kept') {
          deps.logger.warn(
            'core-blocks: an automation still names a deleted device, kept as it is',
            {
              tags: { deviceId },
              meta: { blockId, reason: plan.why, detail: plan.detail },
            },
          )
          continue
        }
        try {
          await deps.saveCode(blockId, plan.code)
          recipesTrimmed += 1
          deps.logger.info('core-blocks: a deleted device was taken out of an automation', {
            tags: { deviceId },
            meta: { blockId },
          })
          if (plan.stillNames) {
            deps.logger.warn(
              'core-blocks: a trigger or condition still names a deleted device, kept as it is',
              { tags: { deviceId }, meta: { blockId } },
            )
          }
        } catch (error: unknown) {
          deps.logger.warn(
            'core-blocks: an automation could not be rewritten without a deleted device',
            {
              tags: { deviceId },
              meta: { blockId, error: errorText(error) },
            },
          )
          throw error
        }
      }
      if (unresolved) {
        throw new Error(`core-blocks: no composition is known for composed device ${deviceId}`)
      }
      return {
        counts: {
          compositions,
          'automations-deleted': automationsDeleted,
          'automations-unlinked': automationsUnlinked,
          'automations-trimmed': recipesTrimmed,
          'schedulers-trimmed': schedulersTrimmed,
          'schedulers-switched-off': schedulersSwitchedOff,
        },
      }
    },
    describeDeviceUse: async ({ deviceId }): Promise<DeviceUseResult> => {
      const references: DeviceReference[] = []
      try {
        const ownedId = await deps.composed.blockOf(deviceId)
        if (ownedId !== null) {
          const owned = deps.blocks().find((b) => b.id === ownedId)
          references.push({
            kind: 'composition',
            owner: CORE_BLOCKS_ADDON_ID,
            refId: ownedId,
            label: owned?.name ?? ownedId,
            effect: 'deleted-with-device',
          })
        }
        for (const ref of linkedTriggers(deps.blocks())) {
          const fate = triggerFate(ref, deviceId)
          if (fate.kind === 'untouched' && ref.sources === null) {
            // Unreadable params: whether it names the device is unknown, never "no".
            references.push({
              kind: 'automation',
              owner: CORE_BLOCKS_ADDON_ID,
              refId: ref.block.id,
              label: `${ref.block.name} (unreadable trigger params: may name this device)`,
              effect: 'kept',
            })
            continue
          }
          if (fate.kind === 'untouched') continue
          references.push({
            kind: 'automation',
            owner: CORE_BLOCKS_ADDON_ID,
            refId: ref.block.id,
            label: ref.block.name,
            effect:
              fate.kind === 'delete'
                ? 'deleted-with-device'
                : fate.kind === 'rewrite'
                  ? 'rewritten'
                  : 'kept',
          })
        }
        for (const scheduler of await deps.schedulers.naming(deviceId)) {
          const change = schedulerWithoutDevice(scheduler, deviceId)
          const trims =
            change !== null &&
            !('error' in change) &&
            change.report.narrowedTargets + change.report.removedSteps > 0
          const stillNames = change === null || 'error' in change || change.report.stillNames
          references.push(
            ...trimmedAndKept(
              {
                kind: 'scheduler',
                owner: CORE_BLOCKS_ADDON_ID,
                refId: scheduler.id,
                label: scheduler.name,
              },
              trims,
              stillNames,
            ),
          )
        }
        const naming = await recipesNaming(deps, deviceId)
        for (const { read } of naming.unknown) {
          references.push({
            kind: 'automation',
            owner: CORE_BLOCKS_ADDON_ID,
            refId: read.block.id,
            label: read.block.name,
            effect: 'kept',
          })
        }
        for (const { read } of naming.found) {
          const plan = read.kind === 'recipe' ? recipeWithoutDevice(read, deviceId, units) : null
          references.push(
            ...trimmedAndKept(
              {
                kind: 'automation',
                owner: CORE_BLOCKS_ADDON_ID,
                refId: read.block.id,
                label: read.block.name,
              },
              plan?.kind === 'rewrite',
              plan?.kind !== 'rewrite' || plan.stillNames,
            ),
          )
        }
      } catch (error: unknown) {
        return { read: 'failed', error: errorText(error), references: [] }
      }
      return { read: 'ok', error: null, references }
    },
    repointDeviceReferences: async (input): Promise<DeviceRepointResult> => {
      const { fromDeviceId, toDeviceId, dryRun } = input
      const selects = repointSelector(input)
      const echo = selectionEcho(input)
      const references: DeviceRepointedReference[] = []
      try {
        for (const ref of linkedTriggers(deps.blocks())) {
          const fate = triggerRepointFate(ref, fromDeviceId, toDeviceId)
          if (fate.kind === 'untouched') continue
          const base = {
            kind: 'automation' as const,
            owner: CORE_BLOCKS_ADDON_ID,
            refId: ref.block.id,
            label: ref.block.name,
          }
          if (!selects(base)) continue
          if (fate.kind === 'hand-edited' || fate.kind === 'unreadable') {
            const detail =
              fate.kind === 'hand-edited'
                ? 'the link was saved by an earlier version, or its code was edited: open it, save it again, then retry'
                : 'the trigger parameters cannot be read: it may name this device'
            deps.logger.warn('core-blocks: a trigger was not re-pointed', {
              tags: { deviceId: fromDeviceId },
              meta: { blockId: ref.block.id, to: toDeviceId, reason: fate.kind },
            })
            references.push({ ...base, outcome: 'cannot-repoint', detail })
            continue
          }
          if (dryRun) {
            references.push({
              ...base,
              outcome: 'would-repoint',
              detail: `device ${fromDeviceId} becomes ${toDeviceId}`,
            })
            continue
          }
          try {
            await rewrite(ref, fate.sources, fate.target)
            deps.logger.info('core-blocks: a trigger was re-pointed', {
              tags: { deviceId: fromDeviceId },
              meta: { blockId: ref.block.id, to: toDeviceId },
            })
            references.push({
              ...base,
              outcome: 'repointed',
              detail: `device ${fromDeviceId} became ${toDeviceId}`,
            })
          } catch (error: unknown) {
            deps.logger.warn('core-blocks: a trigger could not be re-pointed', {
              tags: { deviceId: fromDeviceId },
              meta: { blockId: ref.block.id, to: toDeviceId, error: errorText(error) },
            })
            references.push({ ...base, outcome: 'cannot-repoint', detail: errorText(error) })
          }
        }
        await repointCompositions(deps, input, selects, references)
        await repointActions(deps, input, selects, references)
        await repointSchedulers(deps, input, selects, references)
        await repointRecipes(deps, units, input, selects, references)
      } catch (error: unknown) {
        // What was already written stays reported: a failure after earlier writes is partial.
        return { read: 'failed', error: errorText(error), references, ...echo }
      }
      return { read: 'ok', error: null, references, ...echo }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> => {
      const counts = new Map<number, number>()
      for (const ref of linkedTriggers(deps.blocks())) {
        const ids = [
          ...(typeof ref.targetId === 'number' ? [ref.targetId] : []),
          ...(ref.sources ?? []).flatMap(sourceDeviceIds),
        ]
        for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      for (const read of recipeBlocks(deps.blocks())) {
        for (const id of await recipeDeviceIds(read, deps.templatePayload)) {
          counts.set(id, (counts.get(id) ?? 0) + 1)
        }
      }
      const out: DeviceDataEntry[] = []
      for (const [deviceId, count] of counts) {
        if (deviceId > 0) out.push({ store: 'automations', deviceId, count })
      }
      for (const [deviceId, count] of await deps.schedulers.countByDevice()) {
        if (deviceId > 0) out.push({ store: 'schedulers', deviceId, count })
      }
      for (const [deviceId] of await deps.composed.entries()) {
        out.push({ store: 'compositions', deviceId, count: 1 })
      }
      return out
    },
  }
}
