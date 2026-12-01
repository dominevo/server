/**
 * The judges behind the translation fences that start from a pinned count
 * (i18n plan, section 4: G2, G3, G5, G7, G8, G9; D1111). Each one is a pure
 * function over file contents, so a spec plants one violation and reads the
 * verdict; the scripts in `scripts/check-*.ts` only read the tree and hand the
 * per-package counts to the shrink-only baseline.
 */
import { addLabelKeys } from '../add-label-keys.ts'
import { scanSource } from '../find-untranslated-admin.ts'

export interface FenceSource {
  /** Repo-relative, forward slashes. */
  readonly rel: string
  /** Verbatim contents. */
  readonly source: string
  /** Contents with comments blanked; line numbers survive. */
  readonly code: string
}

export interface FenceFinding {
  /** The package the finding is counted under. */
  readonly bucket: string
  readonly rel: string
  readonly line: number
  readonly what: string
}

/** `packages/<name>` or `server/backend`: the unit a baseline is pinned per. */
export function packageOf(rel: string): string {
  const parts = rel.split('/')
  return parts.slice(0, 2).join('/')
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line += 1
  return line
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 70 ? `${flat.slice(0, 67)}...` : flat
}

function matchesIn(file: FenceSource, pattern: RegExp, what: string): readonly FenceFinding[] {
  return [...file.code.matchAll(pattern)].map((m) => ({
    bucket: packageOf(file.rel),
    rel: file.rel,
    line: lineOf(file.code, m.index),
    what: `${what}: ${clip(m[0])}`,
  }))
}

// ── G2: settings-schema text without its key ────────────────────────

const SCHEMA_FILE = /ConfigUISchema|ConfigSection|ConfigField|fields:\s*\[/

/**
 * A `label` / `description` / `title` literal in a settings schema that has no
 * sibling `*Key`: exactly what the label codemod would still add.
 */
export function findUnkeyedSchemaText(files: readonly FenceSource[]): readonly FenceFinding[] {
  const out: FenceFinding[] = []
  for (const file of files) {
    if (!file.rel.endsWith('.ts') || !SCHEMA_FILE.test(file.source)) continue
    const added = addLabelKeys(file.rel, file.source, 'x').added
    for (const [key, text] of Object.entries(added)) {
      out.push({
        bucket: packageOf(file.rel),
        rel: file.rel,
        line: 0,
        what: `${key}: ${clip(text)}`,
      })
    }
  }
  return out
}

// ── G3: an error message nobody can translate ───────────────────────

const LITERAL_TRPC = /new TRPCError\(\{[^}]*message:\s*(?:'[^']|"[^"]|`[^`$]*`)/g
const LITERAL_ERROR = /new Error\(\s*(?:'[^']|"[^"]|`[^`$]*`)/g
const ROUTER_FILE = /\.router\.ts$/
const INTERNAL_MARK = /\/\/\s*i18n-internal:\s*\S/

function isMarkedInternal(source: string, line: number): boolean {
  const lines = source.split('\n')
  return [lines[line - 1], lines[line - 2]].some((l) => l !== undefined && INTERNAL_MARK.test(l))
}

/**
 * An English-only message a person will read: a literal-message `TRPCError`
 * anywhere, and a literal `Error` constructed in a tRPC router file. A line
 * (or the line above it) carrying `// i18n-internal: <reason>` is an invariant
 * no operator is meant to act on.
 *
 * `wide` adds every literal `Error` in the tree: the upper bound the plan
 * quotes, of which only the part reachable from a procedure or a cap provider
 * method is a real finding. It is a report, not a fence.
 */
export function findUncodedErrors(
  files: readonly FenceSource[],
  wide = false,
): readonly FenceFinding[] {
  const out: FenceFinding[] = []
  for (const file of files) {
    const found = [
      ...matchesIn(file, LITERAL_TRPC, 'TRPCError'),
      ...(wide || ROUTER_FILE.test(file.rel) ? matchesIn(file, LITERAL_ERROR, 'Error') : []),
    ]
    out.push(...found.filter((f) => !isMarkedInternal(file.source, f.line)))
  }
  return out
}

// ── G5: two languages spelled in source ─────────────────────────────

const STRING = String.raw`(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`[^`]*`)'
const INLINE_PAIR = new RegExp(String.raw`\ben:\s*${STRING}\s*,\s*it:\s*['"` + '`]', 'g')
// `t('English', 'Italiano')` and its hero twin `heroText('English', 'Italiano')`: a
// two-language call is refused anywhere. `t('door.open', 'Open')` (a catalog key
// and its English default) and `t('door.open', { n })` are not: a first literal
// shaped like a dotted key is the key. `(?<![\w.$])` keeps `format(` etc. out.
const KEY_SHAPED = /['"`][A-Za-z][\w${}-]*(?:\.[\w${}-]+)+['"`]/.source
const TWO_LANGUAGE_CALL = new RegExp(
  String.raw`(?<![\w.$])(?:heroText\(\s*|t\(\s*(?!${KEY_SHAPED}))${STRING}\s*,\s*['"` + '`]',
  'g',
)

/**
 * A text written in source in both languages: an `{ en: '…', it: '…' }`
 * literal, or a `t('English', 'Italiano')` / `heroText('English', 'Italiano')`
 * call, anywhere in product source. The second language belongs in a catalog
 * (D1111, D1112).
 */
export function findInlineL10n(files: readonly FenceSource[]): readonly FenceFinding[] {
  return files.flatMap((file) => [
    ...matchesIn(file, INLINE_PAIR, 'inline pair'),
    ...matchesIn(file, TWO_LANGUAGE_CALL, 'two-language call'),
  ])
}

// ── G7: an addon page that speaks one language ──────────────────────

const ADDON_PAGE = /^packages\/addon-(?!admin-ui\/)[^/]+\/src\/.+\.tsx$/

/** Visible text in an addon's `.tsx` that does not go through a translation call. */
export function findAddonPageText(files: readonly FenceSource[]): readonly FenceFinding[] {
  return files
    .filter((file) => ADDON_PAGE.test(file.rel))
    .flatMap((file) =>
      scanSource(file.rel, file.source).map((f) => ({
        bucket: packageOf(file.rel),
        rel: file.rel,
        line: f.line,
        what: `${f.kind} ${f.name}: ${clip(f.text)}`,
      })),
    )
}

// ── G8: a date or a number formatted in nobody's language ───────────

const FORMAT_ROOT = /^packages\/(?:addon-admin-ui|ui-library)\/src\//
const NO_LOCALE = String.raw`(?:\)|undefined\b|\[\s*\]|['"])`
const FORMAT_CALL = new RegExp(
  String.raw`(?:\.toLocale(?:Date|Time)?String|\bIntl\.[A-Za-z]+Format)\(\s*${NO_LOCALE}`,
  'g',
)

/**
 * `toLocale*String()` / `Intl.*Format()` called with no locale (the browser's,
 * not the profile's) or with a fixed one, in the admin UI and the UI library.
 */
export function findUnlocalisedFormats(files: readonly FenceSource[]): readonly FenceFinding[] {
  return files
    .filter((file) => FORMAT_ROOT.test(file.rel))
    .flatMap((file) => matchesIn(file, FORMAT_CALL, 'format'))
}

// ── G9: manifest text without its key ───────────────────────────────

export interface ManifestAddonText {
  readonly id: string
  readonly name?: string
  readonly description?: string
}

export interface ManifestSource {
  /** Repo-relative package directory. */
  readonly pkg: string
  readonly addons: readonly ManifestAddonText[]
  /** Keys of the package's English catalog. */
  readonly catalogKeys: ReadonlySet<string>
}

/** An addon manifest `name` / `description` with no `manifest.<id>.*` key in the package catalog. */
export function findUnkeyedManifestText(
  manifests: readonly ManifestSource[],
): readonly FenceFinding[] {
  const out: FenceFinding[] = []
  for (const manifest of manifests) {
    for (const addon of manifest.addons) {
      for (const field of ['name', 'description'] as const) {
        const text = addon[field]
        if (text === undefined || text.trim() === '') continue
        const key = `manifest.${addon.id}.${field}`
        if (manifest.catalogKeys.has(key)) continue
        out.push({
          bucket: manifest.pkg,
          rel: `${manifest.pkg}/package.json`,
          line: 0,
          what: `${key}: ${clip(text)}`,
        })
      }
    }
  }
  return out
}
