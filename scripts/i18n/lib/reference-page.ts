/**
 * `docs/reference/i18n.md`: what the translation system consists of today,
 * derived from the tree — the languages, every catalog with its key count and
 * how much of it each language covers, and every pinned count that still
 * stands between the tree and "nothing is English-only" (D1110).
 *
 * Rendered by `scripts/docs-generate.ts`; the inputs are the locale registry,
 * the catalog files and `scripts/i18n/baselines/*.json`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { z } from 'zod'
import {
  DEFAULT_LOCALE,
  LOCALE_DESCRIPTORS,
  SUPPORTED_LOCALES,
} from '../../../packages/types/src/i18n/locales.ts'
import { loadCatalogPackages } from '../../check-catalogs.ts'

const BaselineSchema = z.record(z.string(), z.number())

interface BundleRow {
  readonly pkg: string
  readonly dir: string
  readonly keys: ReadonlyMap<string, ReadonlySet<string>>
}

/** What each fence counts, in the words the page uses. The script header has the rule. */
const FENCE_SUBJECT: ReadonlyMap<string, string> = new Map([
  ['check-locale-registry', 'a language set spelled outside the registry'],
  ['check-catalogs', 'a catalog key no source names'],
  ['check-schema-text-keyed', 'settings-schema text without a catalog key'],
  ['check-user-error-coded', 'an error message without a translatable code'],
  ['check-no-inline-l10n', 'a text spelled in two languages in source'],
  ['check-addon-page-i18n', 'visible addon-page text that is not translated'],
  ['check-admin-date-locale', 'a date or number formatted without the page language'],
  ['check-manifest-text-keyed', 'an addon name or description without a catalog key'],
])

function mdTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const head = `| ${headers.join(' | ')} |`
  const sep = `| ${headers.map(() => '---').join(' | ')} |`
  return [head, sep, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
}

function leafKeys(value: unknown, prefix: string, out: Set<string>): void {
  if (typeof value === 'string') {
    out.add(prefix)
    return
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return
  for (const [key, child] of Object.entries(value)) {
    leafKeys(child, prefix === '' ? key : `${prefix}.${key}`, out)
  }
}

function readKeys(file: string): ReadonlySet<string> {
  const out = new Set<string>()
  if (!fs.existsSync(file)) return out
  const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  leafKeys(raw, '', out)
  return out
}

function coverage(base: ReadonlySet<string>, other: ReadonlySet<string>): string {
  if (base.size === 0) return '—'
  let have = 0
  for (const key of base) if (other.has(key)) have += 1
  if (have === base.size) return '100%'
  return `${Math.floor((have / base.size) * 100)}% (${base.size - have} missing)`
}

function coverageCells(keys: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] {
  const base = keys.get(DEFAULT_LOCALE) ?? new Set<string>()
  return SUPPORTED_LOCALES.filter((l) => l !== DEFAULT_LOCALE).map((l) =>
    coverage(base, keys.get(l) ?? new Set<string>()),
  )
}

function renderLocales(): string {
  return mdTable(
    ['Code', 'Name', 'Direction', 'Role'],
    SUPPORTED_LOCALES.map((l) => [
      `\`${l}\``,
      LOCALE_DESCRIPTORS[l].displayName,
      LOCALE_DESCRIPTORS[l].direction,
      l === DEFAULT_LOCALE
        ? 'base: every text exists in it, and it travels beside every key'
        : 'translation',
    ]),
  )
}

function renderHubCatalogs(root: string): string {
  const others = SUPPORTED_LOCALES.filter((l) => l !== DEFAULT_LOCALE)
  const rows = loadCatalogPackages(root)
    .toSorted((a, b) => a.namespace.localeCompare(b.namespace))
    .map((pkg) => {
      const keys = new Map<string, ReadonlySet<string>>()
      for (const [lang, raw] of pkg.files) {
        const set = new Set<string>()
        leafKeys(raw, '', set)
        keys.set(lang, set)
      }
      const base = keys.get(DEFAULT_LOCALE) ?? new Set<string>()
      return [`\`${pkg.namespace}\``, `\`${pkg.dir}\``, String(base.size), ...coverageCells(keys)]
    })
  return mdTable(['Namespace', 'Catalog', 'Keys', ...others.map((l) => `\`${l}\``)], rows)
}

function collectBundles(root: string): readonly BundleRow[] {
  const out: BundleRow[] = []
  for (const name of fs.readdirSync(path.join(root, 'packages')).toSorted()) {
    if (name === 'system') continue
    const dir = path.join(root, 'packages', name, 'src', 'i18n')
    if (!fs.existsSync(path.join(dir, `${DEFAULT_LOCALE}.json`))) continue
    const keys = new Map<string, ReadonlySet<string>>()
    for (const locale of SUPPORTED_LOCALES)
      keys.set(locale, readKeys(path.join(dir, `${locale}.json`)))
    out.push({ pkg: `packages/${name}`, dir: `packages/${name}/src/i18n`, keys })
  }
  return out
}

function renderBundles(root: string): string {
  const others = SUPPORTED_LOCALES.filter((l) => l !== DEFAULT_LOCALE)
  const rows = collectBundles(root).map((b) => [
    `\`${b.pkg}\``,
    `\`${b.dir}\``,
    String((b.keys.get(DEFAULT_LOCALE) ?? new Set<string>()).size),
    ...coverageCells(b.keys),
  ])
  return mdTable(['Package', 'Bundle', 'Keys', ...others.map((l) => `\`${l}\``)], rows)
}

function renderFences(root: string): string {
  const dir = path.join(root, 'scripts', 'i18n', 'baselines')
  const names = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -'.json'.length))
        .toSorted()
    : []
  const summary: string[][] = []
  const sections: string[] = []
  for (const name of names) {
    const pinned = BaselineSchema.parse(
      JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')),
    )
    const buckets = Object.entries(pinned).toSorted(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )
    const total = buckets.reduce((n, [, count]) => n + count, 0)
    summary.push([
      `\`scripts/${name}.ts\``,
      FENCE_SUBJECT.get(name) ?? '—',
      String(total),
      String(buckets.length),
    ])
    if (buckets.length === 0) continue
    sections.push(
      `### \`${name}\` — ${total}`,
      '',
      mdTable(
        ['Where', 'Pinned'],
        buckets.map(([bucket, count]) => [`\`${bucket}\``, String(count)]),
      ),
      '',
    )
  }
  return [mdTable(['Guard', 'Counts', 'Pinned', 'Places'], summary), '', ...sections].join('\n')
}

export function renderI18nReference(root: string, banner: string): string {
  return [
    banner,
    '# Translation reference',
    '',
    'What the translation system consists of today: the languages, every catalog',
    'and how much of it each language covers, and every count of English-only',
    'text that is pinned and may only shrink. The design is in D863 and D1110 to',
    'D1112; this page is the state.',
    '',
    '## Languages',
    '',
    'One registry: `packages/types/src/i18n/locales.ts`. Nothing else spells the',
    'set (`scripts/check-locale-registry.ts`).',
    '',
    renderLocales(),
    '',
    '## Hub catalogs',
    '',
    'Translated by the hub: settings schemas and coded errors. One flat',
    '`i18n/<language>.json` per package, addressed as `namespace:key`. A',
    'language at less than 100% cannot be committed',
    '(`scripts/check-catalogs.ts`).',
    '',
    renderHubCatalogs(root),
    '',
    '## Page bundles',
    '',
    'Translated in the browser: the admin UI and the pages an addon ships.',
    '',
    renderBundles(root),
    '',
    '## Pinned counts',
    '',
    'Each guard counts one kind of text that cannot be translated yet, per',
    'package or file, against `scripts/i18n/baselines/<guard>.json`. A count',
    'above its pin fails; so does a count below it, until the pin is lowered in',
    'the same commit (`npx tsx scripts/<guard>.ts --update`). The rule each guard',
    'applies is in its script header and in `docs/reference/guards.md`.',
    '',
    renderFences(root),
  ].join('\n')
}
