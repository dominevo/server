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
  type DeviceType,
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
  type UnitResolver,
} from '@dominevo/types'
import type { ActionsStore } from './actions-store.js'
import { isGeneratedCode } from './automation-template-instances.js'
import type { ComposedDeviceRowBody } from './record-kinds.js'
import type { PostFoldTarget } from './composition-api.js'
import { compositionRepointFate } from './repoint-references.js'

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
  ) => Promise<void>
  /** The internal actions and the camera links. */
  readonly actions: Pick<ActionsStore, 'repointStepDevices' | 'repointLinks'>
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
  from: number,
  to: number,
  dryRun: boolean,
  targetBecomes: DeviceType | undefined,
  out: DeviceRepointedReference[],
): Promise<void> {
  const fromRef = await deps.refOfDevice(from)
  if (fromRef === null)
    throw new Error(`device ${from} has no identity row to match compositions by`)
  const toRef = await deps.refOfDevice(to)
  if (toRef === null)
    throw new Error(`device ${to} has no identity row to re-point compositions to`)
  const postFold: PostFoldTarget | undefined =
    targetBecomes === undefined ? undefined : { type: targetBecomes, folded: fromRef }
  const ownedId = await deps.composed.blockOf(from)
  for (const block of deps.blocks()) {
    const composition = coreBlockComposition(block)
    if (composition === null || block.id === ownedId) continue
    const fate = compositionRepointFate(composition, fromRef, toRef)
    if (fate.kind === 'untouched') continue
    const base = {
      kind: 'composition' as const,
      owner: CORE_BLOCKS_ADDON_ID,
      refId: block.id,
      label: block.name,
    }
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
    const taken = secondCustomizationOf(deps.blocks(), block, fate.composition)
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
        await deps.checkComposition(block, fate.composition, postFold)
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
  from: number,
  to: number,
  dryRun: boolean,
  out: DeviceRepointedReference[],
): Promise<void> {
  const owner = CORE_BLOCKS_ADDON_ID
  for (const action of await deps.actions.repointStepDevices(from, to, dryRun)) {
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
  try {
    const links = await deps.actions.repointLinks(from, to, dryRun)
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
      if (unresolved) {
        throw new Error(`core-blocks: no composition is known for composed device ${deviceId}`)
      }
      return {
        counts: {
          compositions,
          'automations-deleted': automationsDeleted,
          'automations-unlinked': automationsUnlinked,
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
              effect: 'dropped',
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
                  : 'dropped',
          })
        }
      } catch (error: unknown) {
        return { read: 'failed', error: errorText(error), references: [] }
      }
      return { read: 'ok', error: null, references }
    },
    repointDeviceReferences: async ({
      fromDeviceId,
      toDeviceId,
      dryRun,
      targetBecomes,
    }): Promise<DeviceRepointResult> => {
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
          if (fate.kind === 'hand-edited' || fate.kind === 'unreadable') {
            const detail =
              fate.kind === 'hand-edited'
                ? 'the code was edited by hand: re-point it yourself'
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
        await repointCompositions(deps, fromDeviceId, toDeviceId, dryRun, targetBecomes, references)
        await repointActions(deps, fromDeviceId, toDeviceId, dryRun, references)
      } catch (error: unknown) {
        // What was already written stays reported: a failure after earlier writes is partial.
        return { read: 'failed', error: errorText(error), references }
      }
      return { read: 'ok', error: null, references }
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
      const out: DeviceDataEntry[] = []
      for (const [deviceId, count] of counts) {
        if (deviceId > 0) out.push({ store: 'automations', deviceId, count })
      }
      for (const [deviceId] of await deps.composed.entries()) {
        out.push({ store: 'compositions', deviceId, count: 1 })
      }
      return out
    },
  }
}
