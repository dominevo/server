#!/usr/bin/env tsx
/**
 * Scoped settings are declared by a capability the addon provides, in ONE scope (D986).
 *
 * An addon declares its settings through four hooks on `BaseAddon`, each answering for ONE
 * capability name (`cap`):
 *
 *   clusterSettingsSchema(cap)  deviceDefaultsSchema(cap)  nodeSettingsSchema(cap)
 *   personSettingsSchema(cap)   (D1350: the values are each person's, stored with the users)
 *
 * The rows land in `addon-settings` as `<addonId>.<field>` (cluster and fleet default) or
 * `<addonId>.<field>@<nodeId>` (node). That shape is why three things must hold, and each is a
 * finding here:
 *
 * 1. **The cap is one the manifest provides.** A schema keyed to a cap name nobody provides is a
 *    form that never renders and a value nobody reads.
 * 2. **The scopes of one addon declare disjoint keys.** `cluster`, `device-defaults` and `node`
 *    share the id space `<addonId>.<field>`: one field name in two scopes is one row with two
 *    meanings, the second authority over one fact D224 forbids.
 * 3. **A schema key never contains `@`.** `@` is the node separator the id carries; a key with
 *    one would read as another node's row.
 *
 * Textual, like its neighbours: a hook body is found by its declaration and brace-matched, the cap
 * names are the string literals the body compares its parameter with (`cap === 'x'`,
 * `case 'x':`), and the keys are the `key: '...'` literals in the body plus those of the top-level
 * `const`s and functions of the SAME file it names (one hop). A hook whose body is only
 * `return null` declares nothing and is skipped; any other hook that names no cap is a finding.
 * A schema built from a helper imported from another file is invisible here, and the way to keep it
 * checked is to name the keys in the file that declares the hook.
 *
 * 4. **The addon names those caps up front.** The first config resolve runs before the providers
 *    register, so `scopedSettingsCapabilities()` must list every cap a hook answers for; a cap
 *    left out resolves its node keys from the bare key and builds its secret tree without the
 *    scoped schemas at boot.
 *
 * 5. **A person schema holds no secret.** A `password` field in `personSettingsSchema` is a
 *    finding: a person's row is plain values the hub checks against the schema, not the keychain.
 * 6. **A section's `app` is an app the same package declares.** `app: '<id>'` in a file that
 *    builds a settings schema (it names `ConfigUISchema` or a settings hook) must be the `id` of
 *    an `AppDeclaration` of the same package, written as a string literal or as a `const` of the
 *    package that holds one. A section that names another addon's app is never served, and one
 *    that names no app at all is drawn nowhere a person can reach.
 *
 * Usage: npx tsx scripts/check-scoped-settings-declared.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SCOPE_OF_HOOK: Readonly<Record<string, string>> = {
  clusterSettingsSchema: 'cluster',
  deviceDefaultsSchema: 'device-defaults',
  nodeSettingsSchema: 'node',
  personSettingsSchema: 'person',
}

const HOOK_RE =
  /\b(clusterSettingsSchema|deviceDefaultsSchema|nodeSettingsSchema|personSettingsSchema)\s*\(\s*(\w+)\s*(?::\s*[\w<>|'" ]+)?\)\s*(?::\s*[^{;=]+)?\{/g

export interface ScopedSource {
  readonly rel: string
  readonly content: string
}

export interface ScopedFinding {
  readonly file: string
  readonly message: string
}

/** Strip `//` and block comments, keeping line structure. Strings holding `//` lose their tail; keys stay found. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '')
}

/** The text of the `{ … }` block opening at `open` (inclusive), or the rest of the file. */
function block(content: string, open: number): string {
  let depth = 0
  for (let i = open; i < content.length; i += 1) {
    const ch = content[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return content.slice(open, i + 1)
    }
  }
  return content.slice(open)
}

const TOP_LEVEL_DECL_RE =
  /^(?:export\s+)?(?:async\s+)?(?:const|function|class|interface|type)\s+(\w+)/gm

/** Every top-level declaration of the file, by name: the text from its line to the next declaration. */
function topLevelDeclarations(content: string): ReadonlyMap<string, string> {
  const starts: { name: string; index: number }[] = []
  for (const match of content.matchAll(TOP_LEVEL_DECL_RE)) {
    starts.push({ name: match[1] ?? '', index: match.index ?? 0 })
  }
  const out = new Map<string, string>()
  for (const [i, start] of starts.entries()) {
    out.set(start.name, content.slice(start.index, starts[i + 1]?.index ?? content.length))
  }
  return out
}

function literalsOf(text: string, re: RegExp): string[] {
  return [...text.matchAll(re)].map((m) => m[1] ?? '').filter((s) => s !== '')
}

interface HookDeclaration {
  readonly scope: string
  readonly caps: readonly string[]
  readonly keys: readonly string[]
  /** The `type: '...'` literals the hook reaches: the field types it declares. */
  readonly fieldTypes: readonly string[]
  readonly declaresNothing: boolean
}

function declarationsIn(content: string): HookDeclaration[] {
  const clean = withoutComments(content)
  const decls = topLevelDeclarations(clean)
  const out: HookDeclaration[] = []
  for (const match of clean.matchAll(HOOK_RE)) {
    const hook = match[1] ?? ''
    const param = match[2] ?? 'cap'
    const open = (match.index ?? 0) + match[0].length - 1
    const body = block(clean, open)
    const inner = body.slice(1, -1).trim()
    if (/^return\s+null\s*;?$/.test(inner)) {
      out.push({
        scope: SCOPE_OF_HOOK[hook] ?? hook,
        caps: [],
        keys: [],
        fieldTypes: [],
        declaresNothing: true,
      })
      continue
    }
    const caps = new Set<string>([
      ...literalsOf(body, new RegExp(`\\b${param}\\s*[!=]==?\\s*['"]([^'"]+)['"]`, 'g')),
      ...literalsOf(body, new RegExp(`['"]([^'"]+)['"]\\s*[!=]==?\\s*${param}\\b`, 'g')),
      ...literalsOf(body, /\bcase\s+['"]([^'"]+)['"]\s*:/g),
    ])
    let reachable = body
    for (const ident of new Set(body.match(/\b[A-Za-z_]\w*\b/g) ?? [])) {
      const text = decls.get(ident)
      if (text !== undefined) reachable += `\n${text}`
    }
    const keys = new Set(literalsOf(reachable, /\bkey\s*:\s*['"]([^'"]+)['"]/g))
    out.push({
      scope: SCOPE_OF_HOOK[hook] ?? hook,
      caps: [...caps],
      keys: [...keys],
      fieldTypes: [...new Set(literalsOf(reachable, /\btype\s*:\s*['"]([^'"]+)['"]/g))],
      declaresNothing: false,
    })
  }
  return out
}

/** A `clusterSettingsSchema` hook that declares something: the caps it compares against and the field keys it reaches. */
export interface ClusterHook {
  readonly caps: readonly string[]
  readonly keys: readonly string[]
}

/** Every non-null `clusterSettingsSchema` hook of a source file. `caps` is empty when none could be read. */
export function clusterHooksIn(content: string): readonly ClusterHook[] {
  return declarationsIn(content)
    .filter((d) => d.scope === 'cluster' && !d.declaresNothing)
    .map((d) => ({ caps: d.caps, keys: d.keys }))
}

/** The capabilities a source file declares a `cluster` schema for (its `clusterSettingsSchema` hooks). */
export function clusterSchemaCapsIn(content: string): readonly string[] {
  return [
    ...new Set(
      declarationsIn(content)
        .filter((d) => d.scope === 'cluster' && !d.declaresNothing)
        .flatMap((d) => d.caps),
    ),
  ]
}

/** The cap literals `scopedSettingsCapabilities()` returns, or `null` when the file has no such method. */
function namedCapabilities(content: string): ReadonlySet<string> | null {
  const clean = withoutComments(content)
  const match = /\bscopedSettingsCapabilities\s*\(\s*\)\s*(?::\s*[^{;=]+)?\{/.exec(clean)
  if (match === null) return null
  const body = block(clean, match.index + match[0].length - 1)
  return new Set(literalsOf(body, /['"]([^'"]+)['"]/g))
}

/** The package directory (`packages/<name>`) a source path belongs to, or `null`. */
function packageOf(rel: string): string | null {
  const parts = rel.split('/')
  return parts[0] === 'packages' && parts[1] !== undefined ? `packages/${parts[1]}` : null
}

/**
 * @param manifestCaps the capability names each package's manifest declares, by package directory
 *   (`packages/addon-x`): the union over the addon entries the package ships.
 */
export function findScopedSettingsFindings(
  files: readonly ScopedSource[],
  manifestCaps: ReadonlyMap<string, ReadonlySet<string>>,
): ScopedFinding[] {
  const findings: ScopedFinding[] = []
  for (const { rel, content } of files) {
    const declared = declarationsIn(content).filter((d) => !d.declaresNothing)
    if (declared.length === 0) continue
    const provided = manifestCaps.get(packageOf(rel) ?? '') ?? new Set<string>()
    const named = namedCapabilities(content)
    const needed = new Set(declared.flatMap((d) => d.caps))
    for (const cap of needed) {
      if (named === null || !named.has(cap)) {
        findings.push({
          file: rel,
          message: `scopedSettingsCapabilities() does not name capability "${cap}", which a settings hook answers for: the first config resolve would miss its node keys and secrets`,
        })
      }
    }
    const keyScopes = new Map<string, Set<string>>()
    for (const decl of declared) {
      if (decl.caps.length === 0) {
        findings.push({
          file: rel,
          message: `the ${decl.scope} settings schema names no capability: compare the hook's parameter with a literal (\`cap === 'x'\` or \`case 'x':\`)`,
        })
      }
      for (const cap of decl.caps) {
        if (!provided.has(cap)) {
          findings.push({
            file: rel,
            message: `the ${decl.scope} settings schema names capability "${cap}", which no manifest of ${packageOf(rel) ?? 'this package'} provides`,
          })
        }
      }
      if (decl.scope === 'person' && decl.fieldTypes.includes('password')) {
        findings.push({
          file: rel,
          message:
            'the person settings schema declares a password field: a person schema holds no secret',
        })
      }
      for (const key of decl.keys) {
        if (key.includes('@')) {
          findings.push({
            file: rel,
            message: `the ${decl.scope} settings key "${key}" contains "@", the node separator of the row id`,
          })
        }
        const scopes = keyScopes.get(key) ?? new Set<string>()
        scopes.add(decl.scope)
        keyScopes.set(key, scopes)
      }
    }
    for (const [key, scopes] of keyScopes) {
      if (scopes.size > 1) {
        findings.push({
          file: rel,
          message: `the key "${key}" is declared in more than one scope (${[...scopes].join(', ')}): the scopes of one addon must be disjoint (the home scopes share the id <addonId>.<field>, and a person key is one value per person)`,
        })
      }
    }
  }
  return findings
}

// ── a section's `app` ────────────────────────────────────────────────

/** One `app:` of a settings schema file, resolved to the app id it names (`null`: not resolvable). */
export interface AppFlag {
  readonly file: string
  readonly app: string | null
  /** The text after `app:`, as written. */
  readonly written: string
}

const STRING_CONST_RE =
  /\bconst\s+(\w+)\s*(?::\s*string\s*)?=\s*['"]([^'"]+)['"]\s*(?:as\s+const\s*)?;?\s*$/gm
// `app: true` / `app: false` is a table of section keys, not a section.
const APP_FLAG_RE =
  /^\s*app\s*:\s*(?:['"]([^'"]+)['"]|(?!(?:true|false)\b)([A-Za-z_]\w*))\s*,?\s*$/gm
const APP_ID_RE = /\bid\s*:\s*(?:['"]([^'"]+)['"]|([A-Za-z_]\w*))/g
const SCHEMA_FILE_RE =
  /\bConfigUISchema\b|\b(?:cluster|node|person)SettingsSchema\b|\bdeviceDefaultsSchema\b/

function byPackage(files: readonly ScopedSource[]): ReadonlyMap<string, ScopedSource[]> {
  const out = new Map<string, ScopedSource[]>()
  for (const file of files) {
    const pkg = packageOf(file.rel)
    if (pkg === null) continue
    out.set(pkg, [...(out.get(pkg) ?? []), file])
  }
  return out
}

/** The string constants a package declares, by name (`const X = 'literal'`). */
function stringConstants(files: readonly ScopedSource[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const { content } of files) {
    for (const match of withoutComments(content).matchAll(STRING_CONST_RE)) {
      out.set(match[1] ?? '', match[2] ?? '')
    }
  }
  return out
}

/** Every `app:` a settings schema file of these sources writes, resolved against its package's constants. */
export function appFlagsIn(files: readonly ScopedSource[]): AppFlag[] {
  const out: AppFlag[] = []
  for (const sources of byPackage(files).values()) {
    const constants = stringConstants(sources)
    for (const { rel, content } of sources) {
      if (!SCHEMA_FILE_RE.test(content)) continue
      for (const match of withoutComments(content).matchAll(APP_FLAG_RE)) {
        const literal = match[1]
        const ident = match[2] ?? ''
        out.push({
          file: rel,
          app: literal ?? constants.get(ident) ?? null,
          written: literal ?? ident,
        })
      }
    }
  }
  return out
}

/** The app ids each package declares: the `id` of every object in a file that names `AppDeclaration`. */
export function declaredAppsIn(
  files: readonly ScopedSource[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>()
  for (const [pkg, sources] of byPackage(files)) {
    const constants = stringConstants(sources)
    const ids = new Set<string>()
    for (const { content } of sources) {
      if (!/\bAppDeclaration\b/.test(content)) continue
      for (const match of withoutComments(content).matchAll(APP_ID_RE)) {
        const id = match[1] ?? constants.get(match[2] ?? '')
        if (id !== undefined) ids.add(id)
      }
    }
    out.set(pkg, ids)
  }
  return out
}

/** Rule 6: every `app` of a settings schema names an app its own package declares. */
export function findAppFlagFindings(files: readonly ScopedSource[]): ScopedFinding[] {
  const declared = declaredAppsIn(files)
  const findings: ScopedFinding[] = []
  for (const flag of appFlagsIn(files)) {
    if (flag.app === null) {
      findings.push({
        file: flag.file,
        message: `the section app "${flag.written}" is not a string literal nor a string const of this package: the app it names cannot be checked`,
      })
      continue
    }
    const apps = declared.get(packageOf(flag.file) ?? '') ?? new Set<string>()
    if (!apps.has(flag.app)) {
      findings.push({
        file: flag.file,
        message: `the section app "${flag.app}" is not an app this package declares (declared: [${[...apps].join(', ')}])`,
      })
    }
  }
  return findings
}

// ── the repository walk ──────────────────────────────────────────────

const SKIP_DIRS = new Set([
  'dist',
  'node_modules',
  '.git',
  'coverage',
  'generated',
  '__tests__',
  '__mocks__',
])
const SOURCE_RE = /\.(?:ts|tsx|mts)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts)$/

export function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The capability names a package.json's `dominevo.addons[].capabilities[].name` declare. */
export function capsOfManifest(raw: unknown): Set<string> {
  const caps = new Set<string>()
  const dominevo = isRecord(raw) ? raw['dominevo'] : undefined
  const addons = isRecord(dominevo) ? dominevo['addons'] : undefined
  if (!Array.isArray(addons)) return caps
  for (const addon of addons) {
    const list = isRecord(addon) ? addon['capabilities'] : undefined
    if (!Array.isArray(list)) continue
    for (const cap of list) {
      const name = typeof cap === 'string' ? cap : isRecord(cap) ? cap['name'] : undefined
      if (typeof name === 'string') caps.add(name)
    }
  }
  return caps
}

/** Every runtime source of every package, with the capabilities each manifest provides. */
export interface RepositorySources {
  readonly sources: readonly ScopedSource[]
  readonly manifestCaps: ReadonlyMap<string, ReadonlySet<string>>
}

export function readRepositorySources(root: string = ROOT): RepositorySources {
  const manifestCaps = new Map<string, ReadonlySet<string>>()
  const sources: ScopedSource[] = []
  for (const pkg of readdirSync(path.join(root, 'packages'))) {
    const dir = path.join(root, 'packages', pkg)
    try {
      manifestCaps.set(
        `packages/${pkg}`,
        capsOfManifest(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf-8'))),
      )
    } catch {
      continue
    }
    const paths: string[] = []
    walk(path.join(dir, 'src'), paths)
    for (const p of paths) {
      sources.push({
        rel: path.relative(root, p).split(path.sep).join('/'),
        content: readFileSync(p, 'utf-8'),
      })
    }
  }
  return { sources, manifestCaps }
}

function main(): void {
  const { sources, manifestCaps } = readRepositorySources()
  const findings = [
    ...findScopedSettingsFindings(sources, manifestCaps),
    ...findAppFlagFindings(sources),
  ]
  if (findings.length === 0) {
    console.log(
      `check-scoped-settings-declared: ${sources.length} runtime files, every scoped schema is declared by a provided capability, keys disjoint and without "@", every section app declared by its package`,
    )
    return
  }
  console.error(
    'check-scoped-settings-declared: a scoped settings declaration is malformed (D986, D1350):',
  )
  for (const f of findings) console.error(`  ${f.file}: ${f.message}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
