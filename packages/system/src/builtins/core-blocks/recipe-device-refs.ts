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
 * READ for a numeric device id. Comments and known durations or levels do not
 * count; an occurrence that cannot be explained is `unclear`, never "no", so
 * the caller refuses instead of losing a reference (`codeNamesDevice`).
 */
import {
  type AutomationRecipe,
  AutomationRecipeSchema,
  type AutomationTemplatePayload,
  type CoreBlock,
  codeFingerprint,
  coreBlockComposition,
  deviceIdsNamedIn,
  errMsg,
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
  type StoredAutomationCode,
} from '@dominevo/types'
import { isGeneratedCode } from './automation-template-instances.js'
import { lostNamesReason } from './lost-names-reason.js'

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

const DEVICE_KEY = /^(?:\w*[dD]eviceId|device)$/
const DEVICE_LIST_KEY = /^(?:\w*[dD]eviceIds|ids|devices)$/
/** The keys that hold a duration or a level and nothing else. A generic name (`x`, `value`) is not here. */
const HARMLESS_KEY =
  /^(?:delay|ms|seconds|minutes|hours|timeout|timeoutMs|debounceMs|forMs|level|brightness)$/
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
/** The generator's own wait helper: its argument is a duration. */
const WAIT_CALL = 'sleep'
const NUMBER_TOKEN =
  /(?<![\w$.])(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)n?(?![\w$]|\.\d)/g

/** What reading hand-written code for a device id can answer. */
export type CodeNaming =
  | { readonly kind: 'names' }
  | { readonly kind: 'no' }
  /** The id occurs where this reader cannot tell what it is. */
  | { readonly kind: 'unclear'; readonly reason: string }

type Position = 'device' | 'harmless' | 'unknown'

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

/** The last identifier of the expression that ends just before `end`. */
function lastSegment(text: string, end: number): string | null {
  return /([\w$]+)[?]?\s*$/.exec(text.slice(0, end))?.[1] ?? null
}

/**
 * What stands around the occurrence at `start`. `device`: the generator or the scripting API puts
 * a device id exactly there. `harmless`: a duration or a level, by an explicit short list of keys
 * and the wait helper. Everything else is `unknown`.
 */
function positionOf(text: string, start: number): Position {
  const before = text.slice(0, start).replace(/\s+$/, '')
  const key = /(["']?)([\w$]+)\1\s*:$/.exec(before)?.[2]
  if (key !== undefined && !before.endsWith('?')) {
    if (DEVICE_KEY.test(key) || DEVICE_LIST_KEY.test(key)) return 'device'
    return HARMLESS_KEY.test(key) ? 'harmless' : 'unknown'
  }
  const op = /(===|!==|==|!=)$/.exec(before)?.[1]
  if (op !== undefined) {
    const left = lastSegment(before, before.length - op.length)
    return left !== null && DEVICE_KEY.test(left) ? 'device' : 'unknown'
  }
  const inside = enclosing(text, start)
  if (inside?.open === '[') {
    const head = text.slice(0, inside.at).replace(/\s+$/, '')
    const listKey = /(["']?)([\w$]+)\1\s*:$/.exec(head)?.[2]
    return listKey !== undefined && DEVICE_LIST_KEY.test(listKey) ? 'device' : 'unknown'
  }
  if (inside?.open === '(') {
    const callee = lastSegment(text.slice(0, inside.at), inside.at)
    if (callee === WAIT_CALL) return 'harmless'
    if (callee !== null && DEVICE_FIRST_ARG.has(callee) && inside.arg === 0) return 'device'
    if (callee !== null && DEVICE_ARG_AT[callee] === inside.arg) return 'device'
  }
  return 'unknown'
}

/**
 * The code without comments. A string is blanked unless it is a property key or its whole trimmed
 * content is a number; a template keeps its `${ }` interiors and the chunks that are a bare number.
 */
function readable(code: string): string {
  const bare = (body: string): boolean => /^\s*\d+\s*$/.test(body)
  return withoutComments(code).replace(
    /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1(\s*:)?/g,
    (whole, q, body, colon) => {
      if (colon !== undefined && /^[\w$]+$/.test(body)) return whole
      if (q !== '`') return bare(body) ? whole : `${q}${' '.repeat(body.length)}${q}${colon ?? ''}`
      const kept = body
        .split(/(\$\{[^}]*\})/)
        .map((part: string) =>
          part.startsWith('${') || bare(part) ? part : ' '.repeat(part.length),
        )
        .join('')
      return `${q}${kept}${q}${colon ?? ''}`
    },
  )
}

/**
 * Whether hand-written code names `deviceId`, answering `unclear` by default.
 *
 * `no` only when the id does not occur outside comments: not as a number literal (7.0, 0x7 and 7n
 * count, 17 and 7.5 do not), not as a string or template chunk that is just the id, not inside
 * `${ }`. An occurrence is harmless only as the value of a duration or level key from a short
 * list, or as the argument of the generator's wait helper. `names` for the positions that are
 * certain: a `deviceId:` / `ids:` key, the device argument of `readCapSlice`, `readField`,
 * `.call` and `lockPrincipalPasses`, a comparison with a `deviceId`. Every other occurrence
 * (a comparison with a reading, arithmetic, a constant, an alias, a spread) is `unclear` with its
 * reason. An id built at run time (`3 + 4`, read from a map) cannot be found at all.
 */
export function codeNamesDevice(code: string, deviceId: number): CodeNaming {
  const text = readable(code)
  const unexplained: number[] = []
  for (const m of text.matchAll(NUMBER_TOKEN)) {
    if (Number(m[0].replace(/n$/, '')) !== deviceId) continue
    const position = positionOf(text, m.index)
    if (position === 'device') return { kind: 'names' }
    if (position === 'unknown') unexplained.push(m.index)
  }
  const [first] = unexplained
  if (first === undefined) return { kind: 'no' }
  const line = text.slice(0, first).split('\n').length
  return {
    kind: 'unclear',
    reason: `the id ${deviceId} occurs on line ${line} where this reader cannot tell whether it is a device (a comparison, arithmetic, a constant, an alias or a string)`,
  }
}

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

type GeneratedCode =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly why: string }

/** What a rewrite of `stored` with nobody watching would save. */
function rewritten(
  stored: StoredAutomationCode,
  next: AutomationRecipe,
  units: UnitResolver,
): GeneratedCode {
  const why = lostNamesReason(stored, next)
  return why === null ? generated(stored.name, next, units) : { ok: false, why }
}

/** The code the editor would save for this recipe, or why it would refuse to. */
function generated(name: string, recipe: AutomationRecipe, units: UnitResolver): GeneratedCode {
  const prepared = prepareRecipeUnits(recipe, units)
  if (!prepared.ok) return { ok: false, why: prepared.error }
  try {
    return { ok: true, code: generateAutomationBlock({ name, recipe: prepared.recipe }) }
  } catch (error: unknown) {
    return { ok: false, why: errMsg(error) }
  }
}

/**
 * The fingerprint to store on a block whose `code` is exactly what the generator writes for the
 * recipe it carries; null when the code has no recipe or was edited.
 */
export function generatedHashOf(name: string, code: string, units: UnitResolver): string | null {
  const read = readRecipeLiteral(code)
  if (read.status !== 'recipe') return null
  const now = generated(name, read.recipe, units)
  return now.ok && now.code === code ? codeFingerprint(code) : null
}

export type FingerprintAtStart =
  | { readonly kind: 'stamp'; readonly hash: string }
  | { readonly kind: 'left'; readonly reason: string }
  /** Hand-written code: there is nothing to stamp. */
  | { readonly kind: 'script' }

/** What the pass at start does with a block that has no fingerprint. */
export function fingerprintAtStart(
  name: string,
  code: string,
  units: UnitResolver,
): FingerprintAtStart {
  const read = readRecipeLiteral(code)
  if (read.status === 'none') return { kind: 'script' }
  if (read.status === 'invalid') return { kind: 'left', reason: read.detail }
  const lost = lostNamesReason({ name, code }, read.recipe)
  if (lost !== null) return { kind: 'left', reason: lost }
  const now = generated(name, read.recipe, units)
  if (!now.ok) return { kind: 'left', reason: now.why }
  return now.code === code
    ? { kind: 'stamp', hash: codeFingerprint(code) }
    : { kind: 'left', reason: 'the code is not what the generator writes for its recipe today' }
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
  const now = generated(block.name, read.recipe, units)
  return now.ok && now.code === block.code
}

export type RecipeRewrite =
  | { readonly kind: 'rewrite'; readonly code: string }
  | { readonly kind: 'cannot'; readonly why: 'hand-edited' | 'unreadable'; readonly detail: string }

/**
 * An old save and a hand edit look the same: neither has a fingerprint that matches. A save from the
 * editor writes the code again from the recipe, so it helps the first and loses the edit of the second.
 */
export const NOT_REGENERABLE =
  'its code is not what the editor writes today: an earlier version saved it, or somebody edited the code. If nobody did, open it and save it again. If somebody did, saving it drops that edit: change the device in the code instead'

/** The recipe after `change`, as the code to save, or why it cannot be. */
async function regenerate(
  read: RecipeBlockRead & { kind: 'recipe' },
  next: AutomationRecipe,
  units: UnitResolver,
): Promise<RecipeRewrite> {
  const now = rewritten(read.block, next, units)
  if (!now.ok) {
    return {
      kind: 'cannot',
      why: 'unreadable',
      detail: `the rewritten recipe does not prepare: ${now.why}`,
    }
  }
  return { kind: 'rewrite', code: now.code }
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
    return { kind: 'cannot', why: 'hand-edited', detail: NOT_REGENERABLE }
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
    return { kind: 'kept', why: 'hand-edited', detail: NOT_REGENERABLE }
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
  const now = rewritten(read.block, actions.data, units)
  if (!now.ok) {
    return {
      kind: 'kept',
      why: 'unreadable',
      detail: `the recipe without the device does not prepare: ${now.why}`,
    }
  }
  return {
    kind: 'rewrite',
    code: now.code,
    stillNames: deviceIdsNamedIn(actions.data).includes(deviceId),
  }
}
