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
const LIST_PROPERTY = /["']?\b(?:\w*[dD]eviceIds|ids|devices)["']?\s*:\s*(\[[^\]]*\]|[\w$.]+)/g
const NUMBER = /^\d+$/
const DEVICE_KEY = /^(?:\w*[dD]eviceId|device)$/
const DEVICE_LIST_KEY = /^(?:\w*[dD]eviceIds|ids|devices)$/
/** A property whose value is never a device: a time, a level, a size. */
const NOT_DEVICE_KEY =
  /^(?:delay|ms|\w*Ms|seconds|\w*Seconds|minutes|hours|timeout|interval|duration|level|brightness|value|threshold|min|max|port|count|limit|temperature|volume|percent|position|x|y|width|height|hold|retries|score|confidence|minScore|hour|minute|second|at)$/
/** Calls whose first argument is a device id: the generator's readers and the scripting API's `.call`. */
const DEVICE_FIRST_ARG = new Set([
  'readCapSlice',
  'readField',
  'callCap',
  'actuate',
  'getBindings',
  'getProviderForDevice',
  'call',
])
/** Calls whose argument at the given index is a device id. */
const DEVICE_ARG_AT: Readonly<Record<string, number>> = { lockPrincipalPasses: 1 }
/** Calls whose arguments are durations. */
const TIME_CALLS = new Set(['setTimeout', 'setInterval', 'sleep', 'delay', 'wait'])

/** What reading hand-written code for a device id can answer. */
export type CodeNaming =
  | { readonly kind: 'names' }
  | { readonly kind: 'no' }
  /** A device position holds something this reader cannot resolve, or the number stands where it cannot be told. */
  | { readonly kind: 'unclear'; readonly reason: string }

type Position = 'device' | 'not-device' | 'unknown'

/** Where the nearest unclosed bracket before `index` is, and which argument of it `index` is. */
function enclosing(
  text: string,
  index: number,
): { readonly open: string; readonly at: number; readonly arg: number } | null {
  let depth = 0
  let arg = 0
  for (let i = index - 1; i >= 0; i -= 1) {
    const ch = text.charAt(i)
    if (ch === ')' || ch === ']' || ch === '}') depth += 1
    else if (ch === '(' || ch === '[' || ch === '{') {
      if (depth === 0) return { open: ch, at: i, arg }
      depth -= 1
    } else if (ch === ',' && depth === 0) arg += 1
  }
  return null
}

/** The last identifier segment of the expression that ends just before `end`. */
function lastSegment(text: string, end: number): string | null {
  const m = /([\w$]+)[?]?\s*$/.exec(text.slice(0, end))
  return m?.[1] ?? null
}

/**
 * Classify the token `[start, end)` (a number, or a constant that holds the id) by what surrounds
 * it. `device`: the generator or the scripting API puts a device id exactly there. `not-device`:
 * provably a time, a level or a comparison with a reading. Anything else is `unknown`.
 */
function positionOf(text: string, start: number, end: number): Position {
  const before = text.slice(0, start).replace(/\s+$/, '')
  const after = text.slice(end)
  const key = /(["']?)([\w$]+)\1\s*:$/.exec(before)?.[2]
  if (key !== undefined && !before.endsWith('?')) {
    if (DEVICE_KEY.test(key) || DEVICE_LIST_KEY.test(key)) return 'device'
    if (NOT_DEVICE_KEY.test(key)) return 'not-device'
    return 'unknown'
  }
  const op = /(===|!==|==|!=|<=|>=|<|>)$/.exec(before)?.[1]
  if (op !== undefined) {
    const left = lastSegment(before, before.length - op.length)
    if (left === null) return 'unknown'
    if (DEVICE_KEY.test(left)) return 'device'
    return left === 'id' ? 'unknown' : 'not-device'
  }
  const rightOp = /^\s*(?:===|!==|==|!=|<=|>=|<|>)\s*([\w$.]+)/.exec(after)?.[1]
  if (rightOp !== undefined) {
    const right = rightOp.split('.').pop() ?? rightOp
    if (DEVICE_KEY.test(right)) return 'device'
    return right === 'id' ? 'unknown' : 'not-device'
  }
  if (/[+\-*/%]$/.test(before) || /^\s*[+\-*/%]/.test(after)) return 'not-device'
  const inside = enclosing(text, start)
  if (inside === null) return 'unknown'
  if (inside.open === '[') {
    const head = text.slice(0, inside.at).replace(/\s+$/, '')
    const listKey = /(["']?)([\w$]+)\1\s*:$/.exec(head)?.[2]
    if (listKey !== undefined && DEVICE_LIST_KEY.test(listKey)) return 'device'
    return 'unknown'
  }
  if (inside.open === '(') {
    const callee = lastSegment(text.slice(0, inside.at), inside.at)
    if (callee === null) return 'unknown'
    if (TIME_CALLS.has(callee)) return 'not-device'
    if (DEVICE_FIRST_ARG.has(callee) && inside.arg === 0) return 'device'
    if (DEVICE_ARG_AT[callee] === inside.arg) return 'device'
  }
  return 'unknown'
}

/** A numeric token, or a constant name, at every place `word` stands as a whole token. */
function occurrences(text: string, word: string): readonly number[] {
  const out: number[] = []
  const pattern = new RegExp(`(?<![\\w$.])${word.replace(/\$/g, '\\$')}(?![\\w$]|\\.\\d)`, 'g')
  for (const m of text.matchAll(pattern)) out.push(m.index)
  return out
}

/** The code without comments, and with the text of a string blanked unless it is a property key. */
function readable(code: string): string {
  const text = withoutComments(code)
  return text.replace(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1(\s*:)?/g, (whole, q, body, colon) =>
    colon !== undefined && /^[\w$]+$/.test(body)
      ? whole
      : `${q}${' '.repeat(body.length)}${q}${colon ?? ''}`,
  )
}

/**
 * Whether hand-written code names `deviceId`. A number is judged by what surrounds it: a device
 * position (`deviceId: N`, `ids: [..]`, the first argument of `readCapSlice` / `readField` /
 * `.call`, the second of `lockPrincipalPasses`, a comparison with a `deviceId`) names it; a time, a
 * level or a comparison with a reading provably does not; a constant (`const LAMP = N`,
 * `const IDS = [N, M]`) is followed to every place it is used. A number in a position that cannot be
 * told, or a device position holding an expression this cannot resolve while the number occurs
 * elsewhere, is `unclear` with the reason, so the caller refuses instead of guessing.
 */
export function codeNamesDevice(code: string, deviceId: number): CodeNaming {
  const text = readable(code)
  const holders = new Map<string, readonly number[]>()
  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(\d+|\[[^\]]*\])\s*[;,\n]/g,
  )) {
    const [, name, raw] = m
    if (name === undefined || raw === undefined) continue
    const numbers = (raw.startsWith('[') ? raw.slice(1, -1).split(',') : [raw])
      .map((part) => part.trim())
      .filter((part) => NUMBER.test(part))
      .map(Number)
    holders.set(name, numbers)
  }
  const declared = (index: number): boolean =>
    /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*\[?\s*(?:\d+\s*,\s*)*$/.test(text.slice(0, index))
  const unexplained: string[] = []
  const judge = (start: number, length: number, label: string): boolean => {
    const position = positionOf(text, start, start + length)
    if (position === 'device') return true
    if (position === 'unknown') unexplained.push(label)
    return false
  }
  for (const start of occurrences(text, String(deviceId))) {
    if (declared(start)) continue
    if (judge(start, String(deviceId).length, `the number ${deviceId}`)) return { kind: 'names' }
  }
  for (const [name, numbers] of holders) {
    if (!numbers.includes(deviceId)) continue
    for (const start of occurrences(text, name)) {
      if (declared(start) || new RegExp(`\\b(?:const|let|var)\\s+$`).test(text.slice(0, start)))
        continue
      if (judge(start, name.length, `the constant ${name}`)) return { kind: 'names' }
    }
  }
  const unresolved = unresolvedDevicePosition(text, holders)
  if (unresolved !== null && occurrences(text, String(deviceId)).length > 0) {
    return {
      kind: 'unclear',
      reason: `a device position holds \`${unresolved}\`, which cannot be resolved, and the number ${deviceId} appears elsewhere in the code`,
    }
  }
  const [first] = unexplained
  if (first !== undefined) {
    return {
      kind: 'unclear',
      reason: `${first} stands where this reader cannot tell whether it is a device id`,
    }
  }
  return { kind: 'no' }
}

/** The first value in a device position that is neither a number nor a known constant. */
function unresolvedDevicePosition(
  text: string,
  holders: ReadonlyMap<string, readonly number[]>,
): string | null {
  const values: string[] = []
  for (const m of text.matchAll(ID_PROPERTY)) if (m[1] !== undefined) values.push(m[1])
  for (const m of text.matchAll(LIST_PROPERTY)) {
    const raw = m[1] ?? ''
    const parts = raw.startsWith('[') ? raw.slice(1, -1).split(',') : [raw]
    for (const part of parts) if (part.trim() !== '') values.push(part.trim())
  }
  return values.find((value) => !NUMBER.test(value) && !holders.has(value)) ?? null
}

// ── what a recipe block names ──────────────────────────────────────────────

/** Whether any number inside the stored template values is `deviceId`. */
function valuesHold(value: unknown, deviceId: number): boolean {
  if (typeof value === 'number') return value === deviceId
  if (Array.isArray(value)) return value.some((item) => valuesHold(item, deviceId))
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((item) => valuesHold(item, deviceId))
  }
  return false
}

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
  if (payload === null) {
    // The template is gone, so which values are device inputs is unknown. What the instance holds
    // still decides: no value is this number, then it names nothing; one is, then it cannot be
    // re-pointed and says so. One orphan must not hold up every other device's fold.
    return valuesHold(link.values, deviceId) ? 'unknown' : false
  }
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
