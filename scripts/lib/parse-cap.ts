/**
 * Shared `.cap.ts` parser used by both the device-proxy and system-proxy
 * codegen scripts. Reads a single capability file from disk and returns
 * structured info: cap name, scope, methods (with kind + device-bound
 * detection), runtime-state presence, and the camelCase property name.
 *
 * The parsing is purely textual (no TypeScript AST) — capability files
 * follow a small, predictable shape (`as const satisfies CapabilityDefinition`),
 * so a balanced-brace walker over the `methods: { ... }` block is enough
 * and avoids pulling ts-morph into the codegen step.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'

export interface CapMethodInfo {
  readonly name: string
  readonly kind: 'query' | 'mutation' | 'subscription'
  /**
   * True when the method's input schema includes `deviceId: z.number()`.
   * Device-scoped caps are always device-bound by definition; system caps
   * mix device-bound (per-device slices of cluster-wide singletons) and
   * system-bound (cluster-wide commands) methods.
   */
  readonly deviceBound: boolean
  /**
   * True when the method was declared with `optionalMethod()` — a COLLECTION
   * cap's source may legitimately not serve it, so the generated router must
   * check before it calls rather than assuming every provider has it.
   */
  readonly providerOptional: boolean
  /**
   * True when the method was declared with `internal: true` — served by the
   * provider only, never mounted on the router. Generators that emit a
   * caller-facing surface (router types, hooks, system proxy, access map,
   * selectors, descriptions) skip it; the device proxy keeps it, because a
   * hub builtin dispatches it cross-process.
   */
  readonly internal: boolean
}

export interface CapInfo {
  readonly fileName: string // e.g. 'snapshot.cap.js' (rewritten for ESM imports)
  readonly exportName: string // e.g. 'snapshotCapability'
  readonly capName: string // kebab-case, e.g. 'snapshot-provider'
  readonly propertyName: string // camelCase, e.g. 'snapshotProvider'
  readonly scope: 'device' | 'system'
  readonly methods: readonly CapMethodInfo[]
  /** True when the cap declares `runtimeState: <ZodObject>`. */
  readonly hasRuntimeState: boolean
  /**
   * `durability: 'session' | 'restored'` as declared, or `null` when the cap
   * declares none. Only meaningful alongside `hasRuntimeState`; a
   * `runtimeState` cap with `null` here is what
   * `scripts/check-runtime-state-durability.ts` refuses.
   */
  readonly durability: 'session' | 'restored' | null
  /**
   * `volatileStateFields: [...]` as declared — the slice's clock fields,
   * persisted but excluded from the compare that decides whether a write is
   * worth a commit. Empty when the cap declares none.
   */
  readonly volatileStateFields: readonly string[]
  /** `restoredStateFields: [...]` as declared; `null` when the cap persists its whole slice. */
  readonly restoredStateFields: readonly string[] | null
  /** `restoredFieldRenames: { old: 'new' }` as declared; empty when none. */
  readonly restoredFieldRenames: Readonly<Record<string, string>>
  /** True when the cap declares `status: { ... }`. */
  readonly hasStatus: boolean
  /**
   * True when the cap declares `internal: true` — server-internal cap
   * consumed in-process only, never mounted on the public AppRouter.
   * Generators that emit consumer-facing surface (system-proxy,
   * system-hooks) skip these caps so dead accessors don't ship to the
   * SDK.
   */
  readonly internal: boolean
  /**
   * Optional semantic role used by the admin UI's unified Integrations
   * page to group caps by external-system kind. `null` when the cap
   * doesn't declare `providerKind`.
   */
  readonly providerKind: string | null
}

export function kebabToCamel(s: string): string {
  return s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
}

/**
 * The FIRST top-level argument of a `method(...)` call body — its INPUT
 * schema. Device-bound detection reads only this: a `deviceId: z.number()` in
 * the OUTPUT schema (a per-camera row in what the method returns) is data about
 * a device, not a routing key, and testing the whole call marked such a method
 * device-bound (`pipelineOrchestrator.rebalance` had to hoist its skip schema
 * out of the method to dodge it). Expects the comment-blanked text.
 */
function inputArgument(callBody: string): string {
  return topLevelParts(callBody)?.[0] ?? callBody
}

/** What a `/` right after one of these (or at the start) opens: a regex literal, not a division. */
const BEFORE_A_REGEX = /[(,=:[!&|?{};+\-*%<>~^]/

/**
 * The index of the `/` that closes the regex literal opened at `open`, or -1 when the line ends
 * first. A `/` inside a character class (`[/']`) or after a backslash closes nothing.
 */
function regexLiteralEnd(text: string, open: number): number {
  let inClass = false
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\n') return -1
    if (ch === '\\') i++
    else if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) return i
  }
  return -1
}

/**
 * The pieces of `text` between its top-level commas: outside every `()`, `{}`, `[]`, every
 * string, every regex literal and every generic argument list (`z.custom<Map<a, b>>()`). Expects
 * the comment-blanked text.
 *
 * A `<` opens a generic only right after a name or another `>` (`custom<`, `Map<`), which is how
 * a type argument is written and how a formatted comparison is not; a `>` closes one unless it is
 * the head of `=>`. A `/` opens a regex literal where a value is expected (after `(`, `,`, `:` …)
 * and is a division after a name, a number or a closing bracket; a quote inside the literal
 * (`.regex(/^['x]/)`) opens no string.
 *
 * `null` = the split is not known: a `<` it took for a generic, a quote or a regex literal never
 * closed, so everything after it would be read as part of it.
 */
function topLevelParts(text: string): readonly string[] | null {
  const parts: string[] = []
  let depth = 0
  // The bracket depth each open generic started at.
  const generics: number[] = []
  let quote: string | null = null
  // The last character outside a string that is not white space.
  let significant = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? ''
    const prev = i > 0 ? (text[i - 1] ?? '') : ''
    if (quote !== null) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && (significant === '' || BEFORE_A_REGEX.test(significant))) {
      const end = regexLiteralEnd(text, i)
      if (end === -1) return null
      i = end
      significant = '/'
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
    else if (ch === '(' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '}' || ch === ']') depth--
    else if (ch === '<' && /[\w>]/.test(prev)) generics.push(depth)
    else if (ch === '>' && prev !== '=' && generics[generics.length - 1] === depth) generics.pop()
    else if (ch === ',' && depth === 0 && generics.length === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
    if (!/\s/.test(ch)) significant = ch
  }
  if (generics.length > 0 || quote !== null) return null
  parts.push(text.slice(start))
  return parts
}

type MethodKind = 'query' | 'mutation' | 'subscription'

function isMethodKind(value: string | undefined): value is MethodKind {
  return value === 'query' || value === 'mutation' || value === 'subscription'
}

const KIND_HINT =
  "Write `kind: 'query' | 'mutation' | 'subscription'` as a literal in the call's own options."

/**
 * An options entry that names `kind`: the plain or quoted key, the shorthand, a computed key, and
 * any of them as a getter or a setter.
 */
const NAMES_KIND = /^(?:(?:get|set)\s+)?(?:kind\b|'kind'|"kind"|\[)/
/** An accessor: its value is computed when read, so no text here says what it is. */
const ACCESSOR = /^(?:get|set)\s+[\w'"[]/
/** The one spelling that is read: the key, then one of the three kinds as a string literal. */
const KIND_LITERAL = /^(?:kind|'kind'|"kind")\s*:\s*(['"])(\w+)\1(?:\s+as\s+const)?$/

/**
 * The kind a `method(input, output, options)` call declares; no options, or a literal that names
 * none, is a query.
 *
 * `kind` is read as TEXT, so it must be written as a literal in the call's own options. Anything
 * else that could carry a kind would be generated as a query without a word — a model run became
 * a GET that a client caches and retries. So every such spelling is refused here, by name,
 * instead of guessed: options that are a shared constant, a `kind` left to a spread, and a `kind`
 * that is named but is a constant, a shorthand, a computed key, a getter or not one of the three
 * kinds. A call whose arguments cannot be told apart (a quote, a regex literal or a generic that
 * never closes) is refused too.
 */
function methodKindOf(callBody: string, where: string): MethodKind {
  const args = topLevelParts(callBody)
  if (args === null) {
    throw new Error(
      `${where}: cannot read \`kind\` — a quote, a regex literal or a \`<\` read as a generic never closes in the call, so the arguments cannot be told apart. ${KIND_HINT}`,
    )
  }
  // A trailing comma leaves an empty last piece.
  const given = args[args.length - 1]?.trim() === '' ? args.slice(0, -1) : args
  if (given.length > 3) {
    throw new Error(
      `${where}: cannot read \`kind\` — the call reads as ${given.length} arguments, and a method takes an input, an output and its options.`,
    )
  }
  const options = given[2]?.trim() ?? ''
  if (options === '') return 'query'
  if (!options.startsWith('{') || !options.endsWith('}')) {
    throw new Error(
      `${where}: cannot read \`kind\` — the options are not an object literal (${options.slice(0, 40)}). ${KIND_HINT}`,
    )
  }
  const split = topLevelParts(options.slice(1, -1))
  if (split === null) {
    throw new Error(
      `${where}: cannot read \`kind\` — a quote, a regex literal or a \`<\` read as a generic never closes in the options. ${KIND_HINT}`,
    )
  }
  const entries = split.map((entry) => entry.trim())
  let declared: MethodKind | null = null
  for (const entry of entries) {
    if (!NAMES_KIND.test(entry)) continue
    if (ACCESSOR.test(entry)) {
      throw new Error(
        `${where}: cannot read \`kind\` — the options carry \`${entry.slice(0, 40)}\`, a getter or setter, and its value exists only when the code runs. ${KIND_HINT}`,
      )
    }
    const literal = KIND_LITERAL.exec(entry)?.[2]
    if (!isMethodKind(literal)) {
      throw new Error(
        `${where}: cannot read \`kind\` — the options carry \`${entry.slice(0, 40)}\`, which is not \`kind\` written as one of the three kinds in a string literal. ${KIND_HINT}`,
      )
    }
    declared = literal
  }
  if (declared !== null) return declared
  const spread = entries.find((entry) => entry.startsWith('...'))
  if (spread !== undefined) {
    throw new Error(
      `${where}: cannot read \`kind\` — the options spread ${spread} and name no \`kind\` of their own. ${KIND_HINT}`,
    )
  }
  return 'query'
}

/**
 * Parse a single `.cap.ts` file. Returns `null` for files that don't
 * declare a capability (e.g. helpers or schema-only modules without
 * `scope:` and `name:` keys).
 *
 * `capsDir` is the absolute path to `packages/types/src/capabilities`.
 */
export function parseCapFile(capsDir: string, file: string): CapInfo | null {
  const src = fs.readFileSync(path.join(capsDir, file), 'utf8')
  if (!/scope:\s*['"](device|system)['"]/.test(src)) return null
  // The CAPABILITY export, by its naming convention first: a cap file may
  // export other object constants before it (an extension-slot descriptor,
  // D648, is declared above the cap that lists it in `extensionSlots`), and
  // "the first `export const x = {`" then names the descriptor.
  const exportMatch =
    src.match(/export\s+const\s+(\w+Capability)\s*=\s*\{/) ??
    src.match(/export\s+const\s+(\w+)\s*=\s*\{/)
  if (!exportMatch) return null
  // `name:` and `scope:` are read from the capability's OWN block, never the
  // first occurrence in the file — a constant declared above the cap (a slot
  // descriptor, a schema literal) may carry a `name: '…'` of its own.
  const capBlock = src.slice(exportMatch.index ?? 0)
  const scopeMatch = capBlock.match(/scope:\s*['"](device|system)['"]/)
  const nameMatch = capBlock.match(/name:\s*['"]([^'"]+)['"]/)
  if (!scopeMatch || !nameMatch) return null
  const scope = scopeMatch[1] === 'device' ? 'device' : 'system'

  const methods: CapMethodInfo[] = []
  // Offset range of the `methods: { … }` body, blanked below to find the cap-level flags.
  let methodsRange: { start: number; end: number } | null = null
  // Searched in a comment-BLANKED copy, never the raw source. `indexOf` takes
  // the first literal `methods:` anywhere in the file — and a docblock that
  // says "FIVE methods: listSources, …" is anywhere. When that happens the
  // brace walk starts inside prose, the body comes out empty, and the cap
  // generates `const xInterface = {}` with an empty device proxy. **It fails
  // SILENTLY**: no codegen guard notices, and only `tsc` catches it, and only
  // where the generated type happens to be consumed. Measured 2026-09-24 on
  // `recording.cap.ts` and `recording-archive.cap.ts`, both of which parsed as
  // ZERO methods because their headers described what they carry — the author
  // worked around it by rewording the prose, which is a workaround the next
  // author will not know about.
  //
  // Blanking preserves length and newlines, so every offset below — the brace
  // walk, the slice, the line numbers — still indexes the real source.
  // Verified: codegen output is byte-identical across all 159 caps with and
  // without this change, so it fixes a landmine rather than moving anything.
  const scanned = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))
  // The block is `methods: {` — a schema FIELD named `methods` (e.g.
  // `signIn.methods: z.array(...)` in broker.cap.ts) is not it, and matching
  // the bare key made the walk start there and the cap parse as zero methods.
  const methodsMatch = /\bmethods\s*:\s*\{/.exec(scanned)
  const methodsIdx = methodsMatch ? methodsMatch.index : -1
  if (methodsIdx !== -1) {
    const braceIdx = src.indexOf('{', methodsIdx)
    if (braceIdx !== -1) {
      let depth = 1
      let i = braceIdx + 1
      while (i < src.length && depth > 0) {
        if (src[i] === '{') depth++
        else if (src[i] === '}') depth--
        i++
      }
      methodsRange = { start: braceIdx + 1, end: i - 1 }
      const body = src.slice(braceIdx + 1, i - 1)
      const scannedBody = scanned.slice(braceIdx + 1, i - 1)
      // Match `method(` and both wrapper factories — `systemMethod(` (served
      // only by the system provider) and `optionalMethod(` (a collection
      // SOURCE may not serve it). All three define a cap method the
      // router/proxy must surface: which PROVIDERS must implement it is a
      // type-level question, and has nothing to do with whether the method
      // exists on the wire. Missing `optionalMethod` here silently dropped
      // `videoclips.readClipBytes` out of every generated artifact — the
      // router, the proxies, the access map — while the cap file plainly
      // declared it. Longest alternative first, or `method` swallows the tail
      // of the other two.
      const methodRegex = /^\s+(\w+)\s*:\s*(optionalMethod|systemMethod|method)\(/gm
      let m: RegExpExecArray | null
      while ((m = methodRegex.exec(body)) !== null) {
        const name = m[1]!
        const openParenIdx = body.indexOf('(', m.index + name.length)
        let pDepth = 1
        let j = openParenIdx + 1
        while (j < body.length && pDepth > 0) {
          if (body[j] === '(') pDepth++
          else if (body[j] === ')') pDepth--
          j++
        }
        const scannedCall = scannedBody.slice(openParenIdx + 1, j - 1)
        const kind = methodKindOf(scannedCall, `${file}: ${nameMatch[1]}.${name}`)
        const deviceBound = /\bdeviceId\s*:\s*z\.number\(/.test(inputArgument(scannedCall))
        const internalMethod = /\binternal\s*:\s*true\b/.test(scannedCall)
        methods.push({
          name,
          kind,
          deviceBound,
          providerOptional: m[2] === 'optionalMethod',
          internal: internalMethod,
        })
      }
    }
  }

  const hasRuntimeState = /^\s*runtimeState\s*:/m.test(src)
  const durabilityMatch = src.match(/^\s*durability\s*:\s*['"](session|restored)['"]/m)
  const durability = durabilityMatch ? (durabilityMatch[1] as 'session' | 'restored') : null
  const volatileMatch = src.match(/^\s*volatileStateFields\s*:\s*\[([^\]]*)\]/m)
  const volatileStateFields = volatileMatch
    ? [...volatileMatch[1]!.matchAll(/['"]([^'"]+)['"]/g)].map((m2) => m2[1]!)
    : []
  const restoredMatch = src.match(/^\s*restoredStateFields\s*:\s*\[([^\]]*)\]/m)
  const restoredStateFields = restoredMatch
    ? [...restoredMatch[1]!.matchAll(/['"]([^'"]+)['"]/g)].map((m2) => m2[1]!)
    : null
  const renamesMatch = src.match(/^\s*restoredFieldRenames\s*:\s*\{([^}]*)\}/m)
  const restoredFieldRenames: Record<string, string> = {}
  if (renamesMatch) {
    for (const m2 of renamesMatch[1]!.matchAll(
      /['"]?([A-Za-z_$][\w$]*)['"]?\s*:\s*['"]([^'"]+)['"]/g,
    )) {
      restoredFieldRenames[m2[1]!] = m2[2]!
    }
  }
  const hasStatus = /^\s*status\s*:\s*\{/m.test(src)
  const exposesDeviceSettings = /^\s*exposesDeviceSettings\s*:\s*true/m.test(src)
  // Cap level only: the methods body is blanked first, so a method's own
  // `internal: true` (a different flag) never marks the whole cap internal.
  const outsideMethods =
    methodsRange === null
      ? scanned
      : scanned.slice(0, methodsRange.start) +
        scanned.slice(methodsRange.start, methodsRange.end).replace(/[^\n]/g, ' ') +
        scanned.slice(methodsRange.end)
  const internal = /^\s*internal\s*:\s*true/m.test(outsideMethods)
  const providerKindMatch = src.match(/^\s*providerKind\s*:\s*['"]([^'"]+)['"]/m)
  const providerKind = providerKindMatch ? providerKindMatch[1]! : null

  // Auto-inject `getStatus` when the cap declares `status: { ... }` but
  // no explicit `getStatus` method. Always device-bound by contract —
  // `DEVICE_STATUS_METHOD` ships the `deviceId` schema.
  let finalMethods: CapMethodInfo[] =
    hasStatus && !methods.some((mi) => mi.name === 'getStatus')
      ? [
          ...methods,
          {
            name: 'getStatus',
            kind: 'query' as const,
            deviceBound: true,
            providerOptional: false,
            internal: false,
          },
        ]
      : [...methods]

  // Auto-inject the three device-settings contribution methods when
  // `exposesDeviceSettings: true`. These mirror the methods folded in
  // by `expandCapMethods()` at runtime and the codegen'd cap router —
  // every consumer that walks methods needs to see them. All three
  // take `{ deviceId: number }` so they're device-bound by contract.
  if (exposesDeviceSettings) {
    const injected: CapMethodInfo[] = [
      {
        name: 'getDeviceSettingsContribution',
        kind: 'query',
        deviceBound: true,
        providerOptional: false,
        internal: false,
      },
      {
        name: 'getDeviceLiveContribution',
        kind: 'query',
        deviceBound: true,
        providerOptional: false,
        internal: false,
      },
      {
        name: 'applyDeviceSettingsPatch',
        kind: 'mutation',
        deviceBound: true,
        providerOptional: false,
        internal: false,
      },
    ]
    for (const m of injected) {
      if (!finalMethods.some((existing) => existing.name === m.name)) finalMethods.push(m)
    }
  }

  return {
    fileName: file.replace('.ts', '.js'),
    exportName: exportMatch[1]!,
    capName: nameMatch[1]!,
    propertyName: kebabToCamel(nameMatch[1]!),
    scope,
    methods: finalMethods,
    hasRuntimeState,
    durability,
    volatileStateFields,
    restoredStateFields,
    restoredFieldRenames,
    hasStatus,
    internal,
    providerKind,
  }
}

/**
 * Read every `.cap.ts` file in `capsDir` and return the parsed infos.
 * Files that don't declare a capability are skipped silently.
 */
export function parseAllCaps(capsDir: string): readonly CapInfo[] {
  const files = fs.readdirSync(capsDir).filter((f) => f.endsWith('.cap.ts'))
  const out: CapInfo[] = []
  for (const f of files) {
    const info = parseCapFile(capsDir, f)
    if (info) out.push(info)
  }
  return out
}
