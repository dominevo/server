/**
 * The automations made from a template (#527), found and re-expanded where they
 * live: the core-block store. An instance is a block whose recipe literal links
 * to the template (`AutomationRecipe.template`) — there is no second list of
 * instances to keep in step with the blocks.
 *
 * When a template is saved, every instance is re-expanded with its stored
 * values through the same pure function the editor uses, and its code is
 * regenerated and saved through the ordinary block update (compile gate,
 * converge). An instance whose values no longer fit keeps its last good body
 * and is flagged on its link; it is never dropped and never left silent.
 *
 * A block whose code was edited outside the generator (its fingerprint no
 * longer matches `template.codeHash`) is never regenerated over: only its
 * literal is rewritten, to flag it `edited-by-hand`.
 */
import {
  builtinAutomationTemplate,
  isBuiltinTemplateId,
  LINKED_TRIGGER_TARGET_INPUT,
  LINKED_TRIGGER_TEMPLATE_ID,
  migrateLinkedTriggerValues,
  type TemplateInstance,
  ALL_CAPABILITY_DEFINITIONS,
  capUnitResolver,
  generateAutomationBlock,
  instanceCodeHash,
  prepareRecipeUnits,
  readRecipeLiteral,
  reexpandAutomationInstance,
  replaceRecipeLiteral,
  type AutomationRecipe,
  type AutomationTemplatePayload,
  type CoreBlock,
  type IScopedLogger,
  type TemplateAutomationUser,
  type UnitResolver,
} from '@dominevo/types'
import { inLanes, LINK_LAUNCH_LANES } from './block-launch-queue.js'
import { lostNamesReason } from './lost-names-reason.js'

export interface AutomationTemplateInstances {
  /** The automations whose recipe links to the template. */
  using(templateId: string): Promise<readonly TemplateAutomationUser[]>
  /** Re-expand every instance of the template against its new payload. */
  reexpand(templateId: string, payload: AutomationTemplatePayload): Promise<ReexpandReport>
  /**
   * An instance of a built-in this release no longer ships keeps running as it
   * is; it is flagged `missing-template` so the editor says so. Never dropped,
   * never regenerated. Returns how many were newly flagged.
   */
  flagRetired(shippedIds: readonly string[]): Promise<number>
}

/** An instance whose code came out unchanged is counted nowhere: nothing was saved. */
export interface ReexpandReport {
  readonly updated: number
  readonly flagged: number
  readonly failed: number
  /** Instances whose stored values moved to the current shape (D1144); also counted in `updated`. */
  readonly migrated: number
}

export interface AutomationTemplateInstancesDeps {
  readonly blocks: () => readonly CoreBlock[]
  /**
   * The ordinary block update: compile gate, store, converge. `readAt` is the `updatedAt` of the
   * block the code was generated from: a block saved since is refused, never written over.
   */
  readonly saveCode: (blockId: string, code: string, readAt: number) => Promise<void>
  readonly logger: IScopedLogger
  /** The cap unit knowledge the editor stamps a recipe with before codegen. */
  readonly units?: UnitResolver
}

const RETIRED_DETAIL =
  'the built-in template this automation was made from is no longer shipped; it keeps running as it is, edit it as a free automation'

const EDITED_BY_HAND_DETAIL =
  'the code was edited by hand, so the template no longer updates it; convert it to a free automation or create it again from the template'

/** True when the block's code is still exactly what the generator wrote. */
export function isGeneratedCode(code: string, recipe: AutomationRecipe): boolean {
  const stamped = recipe.template?.codeHash
  return stamped !== undefined && instanceCodeHash(code) === stamped
}

/**
 * A link made from the built-in template whose code is still what the generator wrote: declared by
 * the recipe it carries and its fingerprint, never guessed from the code.
 */
export function isUntouchedLink(block: Pick<CoreBlock, 'code' | 'files'>): boolean {
  // The fingerprint covers `code` only: a second file is somebody's own code.
  if (block.files !== undefined && Object.keys(block.files).length > 1) return false
  const read = readRecipeLiteral(block.code)
  return (
    read.status === 'recipe' &&
    read.recipe.template?.templateId === LINKED_TRIGGER_TEMPLATE_ID &&
    isGeneratedCode(block.code, read.recipe)
  )
}

/** The hand-edited block, flagged in its literal and otherwise byte for byte; null when already flagged. */
function flaggedAsEdited(code: string, recipe: AutomationRecipe): string | null {
  const link = recipe.template
  if (link === undefined) return null
  if (link.problems?.some((p) => p.code === 'edited-by-hand') === true) return null
  return replaceRecipeLiteral(code, {
    ...recipe,
    template: {
      ...link,
      problems: [{ code: 'edited-by-hand', detail: EDITED_BY_HAND_DETAIL }],
    },
  })
}

/**
 * A linked trigger made before D1144 stores its limits as `active` / `activeWhen`;
 * the one shape is a `condition`. Returns the recipe carrying the migrated values,
 * `null` when the stored values are unreadable (the row is then left untouched), and
 * the recipe itself when there is nothing to migrate.
 */
function withMigratedValues(
  recipe: AutomationRecipe,
): { readonly recipe: AutomationRecipe; readonly migrated: boolean } | null {
  const link = recipe.template
  if (link === undefined || link.templateId !== LINKED_TRIGGER_TEMPLATE_ID) {
    return { recipe, migrated: false }
  }
  const result = migrateLinkedTriggerValues(link.values)
  if (result.status === 'unreadable') return null
  if (result.status === 'unchanged') return { recipe, migrated: false }
  return {
    recipe: { ...recipe, template: { ...link, values: result.values } },
    migrated: true,
  }
}

function targetDeviceOf(recipe: AutomationRecipe): number | undefined {
  const target = recipe.template?.values[LINKED_TRIGGER_TARGET_INPUT]
  return typeof target === 'number' ? target : undefined
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The automations made from `templateId`, optionally those about `deviceId`:
 * the device one of the template's own `device` inputs names (the commanded
 * device of a linked trigger, never an event source). A template this release
 * does not ship has no declared device inputs, so a device filter matches none.
 */
export function listTemplateInstances(
  blocks: readonly CoreBlock[],
  templateId: string,
  deviceId?: number,
): readonly TemplateInstance[] {
  const deviceKeys =
    builtinAutomationTemplate(templateId)?.payload.inputs.flatMap((input) =>
      input.kind === 'device' ? [input.key] : [],
    ) ?? []
  return blocks.flatMap((block) => {
    const read = readRecipeLiteral(block.code)
    const link = read.status === 'recipe' ? read.recipe.template : undefined
    if (link === undefined || link.templateId !== templateId) return []
    if (deviceId !== undefined) {
      const about = deviceKeys.some((key) => {
        const value = link.values[key]
        return value === deviceId || (Array.isArray(value) && value.some((v) => v === deviceId))
      })
      if (!about) return []
    }
    return [
      {
        blockId: block.id,
        name: block.name,
        enabled: block.enabled,
        updatedAt: block.updatedAt,
        templateId,
        values: link.values,
        ...(link.problems === undefined ? {} : { problems: link.problems }),
      },
    ]
  })
}

interface InstanceBlock {
  readonly block: CoreBlock
  readonly recipe: AutomationRecipe
}

export function automationTemplateInstancesOver(
  deps: AutomationTemplateInstancesDeps,
): AutomationTemplateInstances {
  const units = deps.units ?? capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
  const instancesOf = (templateId: string): readonly InstanceBlock[] =>
    deps.blocks().flatMap((block) => {
      const read = readRecipeLiteral(block.code)
      if (read.status !== 'recipe' || read.recipe.template?.templateId !== templateId) return []
      return [{ block, recipe: read.recipe }]
    })

  return {
    using: async (templateId) =>
      instancesOf(templateId).map(({ block }) => ({
        blockId: block.id,
        name: block.name,
      })),

    flagRetired: async (shippedIds) => {
      let flagged = 0
      for (const block of deps.blocks()) {
        const read = readRecipeLiteral(block.code)
        if (read.status !== 'recipe') continue
        const link = read.recipe.template
        if (link === undefined || !isBuiltinTemplateId(link.templateId)) continue
        if (shippedIds.includes(link.templateId)) continue
        if (link.problems?.some((p) => p.code === 'missing-template') === true) continue
        const code = replaceRecipeLiteral(block.code, {
          ...read.recipe,
          template: {
            ...link,
            problems: [{ code: 'missing-template', detail: RETIRED_DETAIL }],
          },
        })
        if (code === null) continue
        try {
          await deps.saveCode(block.id, code, block.updatedAt)
          flagged += 1
          deps.logger.warn(
            'automation template: an instance of a retired built-in was flagged, it keeps running',
            {
              meta: { templateId: link.templateId, blockId: block.id },
            },
          )
        } catch (error: unknown) {
          deps.logger.warn('automation template: a retired instance could not be flagged', {
            meta: {
              templateId: link.templateId,
              blockId: block.id,
              error: errorText(error),
            },
          })
        }
      }
      return flagged
    },

    reexpand: async (templateId, payload) => {
      let updated = 0
      let flagged = 0
      let failed = 0
      let migrated = 0
      const one = async ({ block, recipe: stored }: InstanceBlock): Promise<void> => {
        const moved = withMigratedValues(stored)
        const deviceId = targetDeviceOf(stored)
        const tags = deviceId === undefined ? {} : { tags: { deviceId } }
        if (moved === null) {
          failed += 1
          deps.logger.warn(
            'automation template: a linked trigger has legacy limits that do not parse, left as it was',
            { ...tags, meta: { templateId, blockId: block.id } },
          )
          return
        }
        const recipe = moved.recipe
        if (!isGeneratedCode(block.code, stored)) {
          const flaggedCode = flaggedAsEdited(block.code, stored)
          if (flaggedCode === null) return
          try {
            await deps.saveCode(block.id, flaggedCode, block.updatedAt)
          } catch (error: unknown) {
            failed += 1
            deps.logger.warn('automation template: a hand-edited instance could not be flagged', {
              meta: {
                templateId,
                blockId: block.id,
                error: errorText(error),
              },
            })
            return
          }
          flagged += 1
          deps.logger.warn(
            'automation template: an instance was edited by hand, it is flagged and not regenerated',
            { ...tags, meta: { templateId, blockId: block.id } },
          )
          if (moved.migrated) {
            deps.logger.warn(
              'automation template: a hand-edited linked trigger still carries its legacy limits (active / activeWhen), its code enforces them and the condition tree is not applied',
              { ...tags, meta: { templateId, blockId: block.id } },
            )
          }
          return
        }
        const next = reexpandAutomationInstance(payload, recipe)
        if (moved.migrated && !next.flagged) {
          deps.logger.info('automation template: a linked trigger moved to a condition tree', {
            ...tags,
            meta: { templateId, blockId: block.id },
          })
        }
        const prepared = prepareRecipeUnits(next.recipe, units)
        if (!prepared.ok) {
          failed += 1
          deps.logger.warn(
            'automation template: an instance could not be prepared, left as it was',
            {
              meta: { templateId, blockId: block.id, error: prepared.error },
            },
          )
          return
        }
        try {
          const code = generateAutomationBlock({
            name: block.name,
            recipe: prepared.recipe,
          })
          if (code === block.code) return
          const lost = lostNamesReason(block, prepared.recipe)
          if (lost !== null) throw new Error(lost)
          await deps.saveCode(block.id, code, block.updatedAt)
        } catch (error: unknown) {
          failed += 1
          deps.logger.warn('automation template: an instance could not be saved, left as it was', {
            meta: { templateId, blockId: block.id, error: errorText(error) },
          })
          return
        }
        if (next.flagged) {
          flagged += 1
          deps.logger.warn(
            'automation template: an instance no longer fits the template, its last body is kept and it is flagged',
            {
              meta: {
                templateId,
                blockId: block.id,
                problems: next.recipe.template?.problems?.map((p) => p.detail),
              },
            },
          )
        } else {
          updated += 1
          if (moved.migrated) migrated += 1
        }
      }
      // Each save compiles: several at a time, and at the hub's start the first launches wait for them.
      await inLanes(instancesOf(templateId), LINK_LAUNCH_LANES, one)
      deps.logger.info('automation template: instances re-expanded', {
        meta: { templateId, updated, flagged, failed, migrated },
      })
      return { updated, flagged, failed, migrated }
    },
  }
}
