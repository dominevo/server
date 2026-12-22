/**
 * The automations written as a RECIPE (a block carrying an `AUTOMATION_RECIPE`
 * literal that is not a linked trigger), read and rewritten when a device is
 * folded into another or deleted (planning#1464).
 *
 * A recipe is read with `readRecipeLiteral`, its device references moved by the
 * ONE walker (`mapDeviceIds`, plus the template input kinds for an instance of
 * a template) and the code regenerated through the editor's own path
 * (`prepareRecipeUnits`, `generateAutomationBlock`). A block that names the
 * device and cannot be regenerated safely is never rewritten: it is reported
 * (`hand-edited`, `unreadable`) so the caller can refuse instead of losing the
 * reference.
 *
 * A block with no recipe is hand-written code. It is touched never; it is only
 * READ for a numeric device id, by the shape of the code (a number in a device
 * position), never by the bare number: a comment like `D1021` or a limit in
 * milliseconds does not name a device.
 */
import {
  type AutomationRecipe,
  AutomationRecipeSchema,
  type AutomationTemplatePayload,
  type CoreBlock,
  codeFingerprint,
  coreBlockComposition,
  deviceIdsNamedIn,
  generateAutomationBlock,
  LINKED_TRIGGER_TEMPLATE_ID,
  mapTemplateValueDevices,
  prepareRecipeUnits,
  readRecipeLiteral,
  reexpandAutomationInstance,
  removeDeviceFromSteps,
  repointDeviceIds,
  type TemplateInputValues,
  TemplateInputValuesSchema,
  templateValueDeviceIds,
  type UnitResolver,
} from '@dominevo/types'
import { isGeneratedCode } from './automation-template-instances.js'

/** What a block is, for the purpose of finding the devices it names. */
export type RecipeBlockRead =
  | { readonly kind: 'recipe'; readonly block: CoreBlock; readonly recipe: AutomationRecipe }
  /** No recipe literal (hand-written), or one that does not read: only its text can be searched. */
  | { readonly kind: 'code'; readonly block: CoreBlock; readonly unreadable: string | null }

/**
 * Every block of the store that is neither a composition nor a linked trigger (those have their
 * own owners), classified by how it can be read.
 */
export function recipeBlocks(blocks: readonly CoreBlock[]): readonly RecipeBlockRead[] {
  return blocks.flatMap((block): RecipeBlockRead[] => {
    if (coreBlockComposition(block) !== null) return []
    const read = readRecipeLiteral(block.code)
    if (read.status === 'recipe') {
      if (read.recipe.template?.templateId === LINKED_TRIGGER_TEMPLATE_ID) return []
      return [{ kind: 'recipe', block, recipe: read.recipe }]
    }
    return [{ kind: 'code', block, unreadable: read.status === 'invalid' ? read.detail : null }]
  })
}

/** Resolves the payload an instance was made from (built in or stored); null when it is gone. */
export type TemplatePayloadOf = (templateId: string) => Promise<AutomationTemplatePayload | null>

// ── reading hand-written code for a device id ──────────────────────────────

/** The code without its comments; string contents are kept (a device id can sit in one). */
function withoutComments(code: string): string {
  let out = ''
  let quote: string | null = null
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charAt(i)
    const next = code.charAt(i + 1)
    if (quote !== null) {
      out += ch
      if (ch === '\\') {
        out += next
        i += 1
      } else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      out += ch
    } else if (ch === '/' && next === '/') {
      while (i < code.length && code.charAt(i) !== '\n') i += 1
      out += '\n'
    } else if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2)
      i = end < 0 ? code.length : end + 1
      out += ' '
    } else out += ch
  }
  return out
}

/** A property that holds one device id: `deviceId`, `sourceDeviceId`, `device`, quoted or not. */
const ID_PROPERTY = /["']?\b(?:\w*[dD]eviceId|device)["']?\s*:\s*([\w$.]+)/g
/** A property that holds a list of device ids: `deviceIds`, `ids`, `devices`. */
const LIST_PROPERTY = /["']?\b(?:\w*[dD]eviceIds|ids|devices)["']?\s*:\s*\[([^\]]*)\]/g
const NUMBER = /^\d+$/

/** What reading hand-written code for a device id can answer. */
export type CodeNaming =
  | { readonly kind: 'names' }
  | { readonly kind: 'no' }
  /** A device position holds something this reader cannot resolve, and the id occurs elsewhere. */
  | { readonly kind: 'unclear'; readonly reason: string }

/**
 * Whether hand-written code names `deviceId`, judged only by the positions the generator and the
 * scripting API put a device in (`deviceId: N`, `ids: [..]`, `deviceIds: [..]`), with a constant
 * (`const LAMP = N`) followed to its use. A plain number that is not in such a position (a limit in
 * ms, a comment, a coordinate) never counts. Where a device position holds an expression this cannot
 * resolve AND the number occurs elsewhere in the code, it says `unclear` with the reason, so the
 * caller refuses instead of guessing.
 */
export function codeNamesDevice(code: string, deviceId: number): CodeNaming {
  const text = withoutComments(code)
  const constants = new Map<string, number>()
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(\d+)\s*[;,\n]/g)) {
    const [, name, value] = m
    if (name !== undefined && value !== undefined) constants.set(name, Number(value))
  }
  const values: string[] = []
  for (const m of text.matchAll(ID_PROPERTY)) if (m[1] !== undefined) values.push(m[1])
  for (const m of text.matchAll(LIST_PROPERTY)) {
    for (const part of (m[1] ?? '').split(',')) if (part.trim() !== '') values.push(part.trim())
  }
  let unresolved: string | null = null
  for (const value of values) {
    const resolved = NUMBER.test(value) ? Number(value) : constants.get(value)
    if (resolved === undefined) unresolved = unresolved ?? value
    else if (resolved === deviceId) return { kind: 'names' }
  }
  if (unresolved !== null) {
    const token = new RegExp(`(?<![\\w$.])${deviceId}(?![\\w$]|\\.\\d)`)
    if (token.test(text)) {
      return {
        kind: 'unclear',
        reason: `a device position holds \`${unresolved}\`, which cannot be resolved, and the number ${deviceId} appears elsewhere in the code`,
      }
    }
  }
  return { kind: 'no' }
}

// ── what a recipe block names ──────────────────────────────────────────────

export async function recipeNamesDevice(
  read: RecipeBlockRead,
  deviceId: number,
  payloadOf: TemplatePayloadOf,
): Promise<boolean | 'unknown' | { readonly unclear: string }> {
  if (read.kind === 'code') {
    const naming = codeNamesDevice(read.block.code, deviceId)
    return naming.kind === 'unclear' ? { unclear: naming.reason } : naming.kind === 'names'
  }
  if (deviceIdsNamedIn(read.recipe).includes(deviceId)) return true
  const link = read.recipe.template
  if (link === undefined) return false
  const payload = await payloadOf(link.templateId)
  if (payload === null) return 'unknown'
  return templateValueDeviceIds(payload.inputs, link.values).includes(deviceId)
}

/** Every device id a recipe block names (for the admin's "data of deleted devices" read). */
export async function recipeDeviceIds(
  read: RecipeBlockRead,
  payloadOf: TemplatePayloadOf,
): Promise<readonly number[]> {
  if (read.kind === 'code') return []
  const ids = new Set(deviceIdsNamedIn(read.recipe))
  const link = read.recipe.template
  const payload = link === undefined ? null : await payloadOf(link.templateId)
  if (link !== undefined && payload !== null) {
    for (const id of templateValueDeviceIds(payload.inputs, link.values)) ids.add(id)
  }
  return [...ids]
}

// ── regenerating ───────────────────────────────────────────────────────────

/** The code the editor would save for this recipe; null when the units do not prepare. */
function generated(name: string, recipe: AutomationRecipe, units: UnitResolver): string | null {
  const prepared = prepareRecipeUnits(recipe, units)
  if (!prepared.ok) return null
  return generateAutomationBlock({ name, recipe: prepared.recipe })
}

/**
 * The fingerprint to store on a block whose `code` is exactly what the generator writes for the
 * recipe it carries; null when the code has no recipe or was edited.
 */
export function generatedHashOf(name: string, code: string, units: UnitResolver): string | null {
  const read = readRecipeLiteral(code)
  if (read.status !== 'recipe') return null
  return generated(name, read.recipe, units) === code ? codeFingerprint(code) : null
}

/**
 * True when nobody edited the block's code: it still has the fingerprint stored when it was saved
 * (even if a later generator would write other text), or an instance of a template still has its
 * own stamp, or it is exactly what today's generator writes for its recipe.
 */
export function isRegenerable(
  read: RecipeBlockRead & { kind: 'recipe' },
  units: UnitResolver,
): boolean {
  const { block } = read
  if (block.generatedHash !== undefined && block.generatedHash === codeFingerprint(block.code)) {
    return true
  }
  if (isGeneratedCode(block.code, read.recipe)) return true
  return generated(block.name, read.recipe, units) === block.code
}

export type RecipeRewrite =
  | { readonly kind: 'rewrite'; readonly code: string }
  | { readonly kind: 'cannot'; readonly why: 'hand-edited' | 'unreadable'; readonly detail: string }

const HAND_EDITED = 'the code was edited by hand or by an older generator: re-point it yourself'

/** The recipe after `change`, as the code to save, or why it cannot be. */
async function regenerate(
  read: RecipeBlockRead & { kind: 'recipe' },
  next: AutomationRecipe,
  units: UnitResolver,
): Promise<RecipeRewrite> {
  const code = generated(read.block.name, next, units)
  if (code === null) {
    return { kind: 'cannot', why: 'unreadable', detail: 'the rewritten recipe does not prepare' }
  }
  return { kind: 'rewrite', code }
}

/** `from` replaced by `to` in a recipe block that names it. */
export async function recipeRepointed(
  read: RecipeBlockRead & { kind: 'recipe' },
  from: number,
  to: number,
  payloadOf: TemplatePayloadOf,
  units: UnitResolver,
): Promise<RecipeRewrite> {
  if (!isRegenerable(read, units)) {
    return { kind: 'cannot', why: 'hand-edited', detail: HAND_EDITED }
  }
  const walked = repointDeviceIds(read.recipe, from, to)
  const parsed = AutomationRecipeSchema.safeParse(walked.value)
  if (!parsed.success) {
    return {
      kind: 'cannot',
      why: 'unreadable',
      detail: parsed.error.issues[0]?.message ?? 'the re-pointed recipe does not parse',
    }
  }
  const link = parsed.data.template
  if (link === undefined) return regenerate(read, parsed.data, units)
  const payload = await payloadOf(link.templateId)
  if (payload === null) {
    return {
      kind: 'cannot',
      why: 'unreadable',
      detail: `the template "${link.templateId}" is gone, its values cannot be re-pointed`,
    }
  }
  const moved = mapTemplateValueDevices(payload.inputs, link.values, (id) =>
    id === from ? to : id,
  )
  const values = TemplateInputValuesSchema.safeParse(moved.values)
  if (!values.success) {
    return {
      kind: 'cannot',
      why: 'unreadable',
      detail: 'the re-pointed template values do not parse',
    }
  }
  return reexpanded(read, parsed.data, values.data, payload, units)
}

async function reexpanded(
  read: RecipeBlockRead & { kind: 'recipe' },
  recipe: AutomationRecipe,
  values: TemplateInputValues,
  payload: AutomationTemplatePayload,
  units: UnitResolver,
): Promise<RecipeRewrite> {
  const link = recipe.template
  if (link === undefined) return regenerate(read, recipe, units)
  const next = reexpandAutomationInstance(payload, { ...recipe, template: { ...link, values } })
  if (next.flagged) {
    return {
      kind: 'cannot',
      why: 'unreadable',
      detail:
        next.recipe.template?.problems?.[0]?.detail ?? 'the instance no longer fits its template',
    }
  }
  return regenerate(read, next.recipe, units)
}

export type RecipeRemoval =
  | { readonly kind: 'untouched' }
  | {
      /** Command targets lost the device; the rest stays. `stillNames` when a trigger / condition keeps it. */
      readonly kind: 'rewrite'
      readonly code: string
      readonly stillNames: boolean
    }
  | {
      readonly kind: 'kept'
      readonly why:
        | 'hand-edited'
        | 'unreadable'
        | 'only-actions'
        | 'template'
        | 'names-in-conditions'
      readonly detail: string
    }

/** A deleted device taken out of a recipe's command targets; everything else it names is kept and reported. */
export function recipeWithoutDevice(
  read: RecipeBlockRead & { kind: 'recipe' },
  deviceId: number,
  units: UnitResolver,
): RecipeRemoval {
  if (read.recipe.template !== undefined) {
    return {
      kind: 'kept',
      why: 'template',
      detail: 'made from a template: change its device in the template values',
    }
  }
  if (!isRegenerable(read, units)) {
    return { kind: 'kept', why: 'hand-edited', detail: HAND_EDITED }
  }
  const removal = removeDeviceFromSteps(read.recipe.actions, deviceId)
  const actions = AutomationRecipeSchema.safeParse({ ...read.recipe, actions: removal.value })
  if (removal.narrowed + removal.removedSteps === 0) {
    return {
      kind: 'kept',
      why: 'names-in-conditions',
      detail: 'a trigger or condition names the device: kept so the rule runs when it did',
    }
  }
  if (!actions.success) {
    return {
      kind: 'kept',
      why: 'unreadable',
      detail: 'the recipe without the device does not parse',
    }
  }
  if (actions.data.actions.length === 0 && read.recipe.actions.length > 0) {
    return {
      kind: 'kept',
      why: 'only-actions',
      detail: 'the device is the only thing the automation acts on: kept, nothing left to do',
    }
  }
  const code = generated(read.block.name, actions.data, units)
  if (code === null) {
    return {
      kind: 'kept',
      why: 'unreadable',
      detail: 'the recipe without the device does not prepare',
    }
  }
  return {
    kind: 'rewrite',
    code,
    stillNames: deviceIdsNamedIn(actions.data).includes(deviceId),
  }
}
