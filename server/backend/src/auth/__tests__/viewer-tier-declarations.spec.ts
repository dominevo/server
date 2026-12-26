/**
 * Guard (planning#857): a client app's own login (a non-admin PERSON session)
 * reaches an addon route or custom action only when it is declared `viewer`.
 * `authenticated` / `protected` now mean "admin or a non-person principal",
 * so a plane a client fetches, left at the old tier, is a silent 403 for every
 * viewer. This spec reads the SOURCES and never skips its core part:
 *
 *  1. every data plane / route declared `authenticated` is in the explicit
 *     {@link ADMIN_TOOL_FILES} list (an admin tool nothing stamps for clients);
 *  2. every plane whose URL a cap output stamps for clients is `viewer`
 *     ({@link CLIENT_PLANE_FILES}: file → how many `viewer` declarations);
 *  3. when `viewer/` is checked out (or `DOMINEVO_VIEWER_DIR` is set), every
 *     `/addon/<id>` the viewer calls resolves to an addon declaring `viewer`
 *     and none `authenticated`, and every `addons.custom` action it calls is
 *     declared `viewer` (or `admin`/`public`), never left `protected`.
 *
 * Disarm: change one `access: 'viewer'` in export-hap's plane back to
 * `'authenticated'` and (1) and (2) fail.
 *
 * There is no URL-stamping hook to enforce this at runtime: addons assemble
 * `/addon/<id>/<prefix>/…` themselves and the facility only knows the prefix.
 * So the guard makes `authenticated` an explicit, reviewed opt-in.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PIPELINE_ANALYTICS_PLANE_ACCESS } from '../../../../../packages/addon-post-analysis/src/pipeline-analytics/data-plane-access.js'

const ROOT = resolve(__dirname, '../../../../..')
const VIEWER_DIR = process.env['DOMINEVO_VIEWER_DIR'] ?? join(ROOT, 'viewer')

/** Routes an admin tool or a machine caller uses; no cap output stamps them for a client app. */
const ADMIN_TOOL_FILES: ReadonlySet<string> = new Set([
  'packages/addon-ai/src/addon.ts', // the test-chat plane
  'packages/addon-ai/src/assist/chat-plane.ts', // a person's chat, gated by the ai.assist feature (D1269); a token is refused
  'packages/develop/src/scaffold/app-page.ts', // scaffold template for an addon's own app page
  'packages/addon-provider-homeassistant/src/ha-export/ha-export.addon.ts', // POST /command, a machine webhook
  'packages/addon-net-tools/src/hub/files-data-plane.ts', // SFTP download and upload, gated by the net-tools.use feature (D1170)
  'packages/addon-net-tools/src/hub/terminal.ts', // the shell socket, gated by the net-tools.use feature (D1170)
])

/** Files that serve client-fetched planes, and the `viewer` declarations they must keep. */
const CLIENT_PLANE_FILES: Readonly<Record<string, number>> = {
  'packages/addon-export-hap/src/hap-export.addon.ts': 2, // clip media + thumb
  'packages/addon-provider-reolink/src/addon.ts': 3, // thumb, media, stream
  'packages/addon-provider-hikvision/src/addon.ts': 3,
  'packages/addon-provider-amcrest/src/addon.ts': 2,
  'packages/addon-pipeline/src/recorder/addon/index.ts': 3, // playback, still, exports
  'packages/addon-pipeline/src/stream-broker/addon.ts': 1, // clientlog
  'packages/addon-media-library/src/media-library.addon.ts': 2, // file + image planes
  'packages/addon-provider-zigbee-z2m/src/z2m-images.ts': 1,
  'packages/system/src/builtins/snapshot/snapshot.addon.ts': 1, // media (link is public, signed)
}

type Tier = 'public' | 'viewer' | 'authenticated' | 'admin'

function isTier(value: string | undefined): value is Tier {
  return value === 'public' || value === 'viewer' || value === 'authenticated' || value === 'admin'
}

interface ManifestAddon {
  readonly id: string
  readonly entry?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isManifestAddon(value: unknown): value is ManifestAddon {
  return isRecord(value) && typeof value['id'] === 'string'
}

/** The `dominevo.addons[]` entries of a parsed package.json; anything malformed reads as none. */
function manifestAddons(pkg: unknown): ManifestAddon[] {
  if (!isRecord(pkg)) return []
  const dominevo = pkg['dominevo']
  if (!isRecord(dominevo)) return []
  const addons = dominevo['addons']
  return Array.isArray(addons) ? addons.filter(isManifestAddon) : []
}
interface Decl {
  readonly file: string
  readonly tier: Tier
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '__tests__', 'testing', 'fixtures'].includes(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name)) out.push(full)
  }
  return out
}

function packageDirs(): string[] {
  return readdirSync(join(ROOT, 'packages'))
    .filter((n) => n.startsWith('addon-') || n === 'system' || n === 'develop')
    .map((n) => join(ROOT, 'packages', n))
}

/** Code lines only: a comment that names a tier is not a declaration. */
function codeLines(text: string): string[] {
  return text.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
}

function declsIn(file: string): Decl[] {
  const rel = relative(ROOT, file)
  const out: Decl[] = []
  for (const line of codeLines(readFileSync(file, 'utf8'))) {
    const m = /access:\s*'(public|viewer|authenticated|admin)'/.exec(line)
    const tier = m?.[1]
    if (isTier(tier)) out.push({ file: rel, tier })
  }
  return out
}

const ALL: Decl[] = packageDirs().flatMap((d) => walk(join(d, 'src')).flatMap(declsIn))

describe('route and plane tiers (planning#857)', () => {
  it('every `authenticated` plane is a named admin tool', () => {
    const stray = ALL.filter((d) => d.tier === 'authenticated' && !ADMIN_TOOL_FILES.has(d.file))
    expect(stray.map((d) => d.file)).toEqual([])
  })

  it.each(Object.entries(CLIENT_PLANE_FILES))('%s keeps %i viewer plane(s)', (file, count) => {
    const got = ALL.filter((d) => d.file === file && d.tier === 'viewer').length
    expect(got).toBeGreaterThanOrEqual(count)
  })

  it('the pipeline-analytics planes a client reads are viewer, its corpora admin', () => {
    expect(PIPELINE_ANALYTICS_PLANE_ACCESS['event-media']).toBe('viewer')
    expect(PIPELINE_ANALYTICS_PLANE_ACCESS['training-export']).toBe('admin')
    expect(PIPELINE_ANALYTICS_PLANE_ACCESS['retrain-export']).toBe('admin')
    expect(PIPELINE_ANALYTICS_PLANE_ACCESS['retrain-frame']).toBe('admin')
    expect(PIPELINE_ANALYTICS_PLANE_ACCESS['debug-export']).toBe('admin')
  })
})

// ── the viewer's own calls ───────────────────────────────────────────

/** addon id → the source directories its routes live in. */
function addonSourceRoots(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const dir of packageDirs()) {
    const pkgFile = join(dir, 'package.json')
    if (!existsSync(pkgFile)) continue
    const pkg: unknown = JSON.parse(readFileSync(pkgFile, 'utf8'))
    for (const a of manifestAddons(pkg)) {
      const entryDir = a.entry !== undefined ? dirname(a.entry).replace(/^\.\/dist/, 'src') : 'src'
      const root = join(dir, entryDir)
      out.set(a.id, [...(out.get(a.id) ?? []), existsSync(root) ? root : join(dir, 'src')])
    }
  }
  return out
}

function viewerSources(): string {
  return walk(join(VIEWER_DIR, 'src'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
}

/** `'<action>': customAction(...)` → its declared auth (default `protected`). */
function customActionTiers(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const dir of packageDirs()) {
    for (const file of walk(join(dir, 'src'))) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(
        /\n\s+'([a-zA-Z]+(?:\.[A-Za-z]+)+)':\s*(?:device)?[cC]ustomAction\(/g,
      )) {
        const start = (m.index ?? 0) + m[0].length
        let depth = 1
        let i = start
        while (depth > 0 && i < text.length) {
          const c = text[i]
          if (c === '(' || c === '{' || c === '[') depth++
          else if (c === ')' || c === '}' || c === ']') depth--
          i++
        }
        const tier = /\bauth:\s*'(\w+)'/.exec(text.slice(start, i))?.[1] ?? 'protected'
        const name = m[1] ?? ''
        out.set(name, (out.get(name) ?? new Set()).add(tier))
      }
    }
  }
  return out
}

const VIEWER_PRESENT = existsSync(join(VIEWER_DIR, 'src'))

describe('the viewer-derived checks', () => {
  it(
    VIEWER_PRESENT
      ? 'viewer/ is present: the viewer-derived checks run'
      : 'viewer/ is ABSENT: the viewer-derived checks did NOT run (git submodule update --init viewer, or set DOMINEVO_VIEWER_DIR)',
    () => {
      if (!VIEWER_PRESENT) {
        process.stderr.write(
          `viewer-tier-declarations: viewer/ NOT checked (${VIEWER_DIR}/src missing)\n`,
        )
      }
      expect(typeof VIEWER_PRESENT).toBe('boolean')
    },
  )
})

describe.runIf(VIEWER_PRESENT)('what the viewer app calls (viewer/ present)', () => {
  const text = viewerSources()

  it('every /addon/<id> it calls resolves to an addon that declares viewer and no authenticated', () => {
    const ids = new Set([...text.matchAll(/\/addon\/([a-z][a-z0-9-]+)/g)].map((m) => m[1] ?? ''))
    // `x` is a test placeholder; `<pagePath>` is the admin SPA's page mount.
    const roots = addonSourceRoots()
    const problems: string[] = []
    for (const id of ids) {
      const dirs = roots.get(id)
      if (dirs === undefined) continue // a vendor path the viewer names in a comment or fixture
      const decls = dirs.flatMap((d) => walk(d).flatMap(declsIn))
      const tiers = new Set(decls.map((d) => d.tier))
      const viaTable = id === 'pipeline-analytics'
      if (viaTable) continue // asserted through PIPELINE_ANALYTICS_PLANE_ACCESS above
      if (tiers.has('authenticated')) problems.push(`${id}: a plane is still authenticated`)
      if (!tiers.has('viewer') && !tiers.has('public')) {
        problems.push(`${id}: no viewer/public declaration found`)
      }
    }
    expect(problems).toEqual([])
  })

  it('every addons.custom action it calls is declared viewer, admin or public — never protected', () => {
    const tiers = customActionTiers()
    const actions = new Set<string>()
    for (const m of text.matchAll(/['"`]([a-z]+\.[A-Za-z]+)['"`]/g)) {
      const name = m[1] ?? ''
      if (/^(nc|face)\./.test(name)) actions.add(name)
    }
    for (const m of text.matchAll(/\baction:\s*['"`]([A-Za-z.]+)['"`]/g)) {
      const name = m[1] ?? ''
      if (tiers.has(name)) actions.add(name)
    }
    const protectedOnes = [...actions].filter((a) => tiers.get(a)?.has('protected') === true)
    const undeclared = [...actions].filter((a) => !tiers.has(a))
    expect(protectedOnes).toEqual([])
    expect(undeclared).toEqual([])
  })
})

describe('the viewer fixture (always runs)', () => {
  it('the actions the viewer needed on 2026-12-03 are declared viewer', () => {
    const tiers = customActionTiers()
    for (const a of ['nc.listRules', 'nc.createRule', 'nc.listArtifacts', 'nc.listTargetKinds']) {
      expect(tiers.get(a)).toEqual(new Set(['viewer']))
    }
  })
})
