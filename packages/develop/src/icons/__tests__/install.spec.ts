import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeAllInside } from '../addon-files.js'
import { type InstallIconOptions, installIcon } from '../install.js'
import { assembleIcon } from '../kit.js'

const body = (x: number): string =>
  `<rect x="${x}" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>`
const svg = assembleIcon({ label: 'Sample', body: body(14) })
const otherSvg = assembleIcon({ label: 'Sample', body: body(12) })

const GLYPH = "icon: { kind: 'glyph', name: 'layout-dashboard' }"
const IMAGE = "icon: { kind: 'image', asset: 'assets/app-icon.svg' }"
/** An app declaration the way the scaffold writes it, with one icon line. */
const appSource = (icon: string): string => `import type { AppDeclaration } from '@dominevo/types'
export const app: AppDeclaration = {
  id: 'a',
  label: { key: 'apps.a', fallback: 'A' },
  ${icon},
  entry: { kind: 'native', route: '/a' },
  reach: { kind: 'hub' },
}
`

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function tmp(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'icon-install-spec-')))
  made.push(dir)
  return dir
}

interface AddonShape {
  readonly addons?: readonly Record<string, unknown>[]
  readonly files?: readonly string[]
  readonly sources?: Readonly<Record<string, string>>
}

function makeAddon(shape: AddonShape = {}): string {
  const dir = tmp()
  const manifest = {
    name: 'addon-a',
    files: shape.files ?? ['dist'],
    dominevo: { addons: shape.addons ?? [{ id: 'a', custom: 'kept' }] },
    after: 'kept',
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest))
  for (const [file, text] of Object.entries(shape.sources ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  return dir
}

const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')
const manifestOf = (dir: string): unknown => JSON.parse(read(dir, 'package.json'))

/** Every file under a directory with its content: equal snapshots mean nothing was written. */
function snapshot(dir: string): Readonly<Record<string, string>> {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  return Object.fromEntries(
    files
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(dir, file), fs.readFileSync(file, 'utf8')]),
  )
}

const install = (addonDir: string, options: Partial<InstallIconOptions> = {}) =>
  installIcon({ addonDir, svg, target: 'addon', ...options })

describe('install_icon into the manifest', () => {
  it('writes the file, points the entry at it, ships it, and keeps the rest', () => {
    const dir = makeAddon()
    const result = install(dir)
    expect(result).toMatchObject({ ok: true, filesWritten: ['assets/icon.svg', 'package.json'] })
    expect(manifestOf(dir)).toEqual({
      name: 'addon-a',
      files: ['dist', 'assets'],
      dominevo: { addons: [{ id: 'a', custom: 'kept', icon: 'assets/icon.svg' }] },
      after: 'kept',
    })
  })

  it('writes the icon as it was read, not the bytes it was given', () => {
    const dir = makeAddon()
    const spaced = svg.replace('<rect x="14"', "<rect   x = '14'\n ").replaceAll('/>', '  />\n')
    install(dir, { svg: `\n  ${spaced}\n\n` })
    const label = 'role="img" aria-label="Sample"'
    const ring = 'cx="32" cy="44" rx="27" ry="7.8" class="o" stroke="#57534e" stroke-width="3.4"'
    expect(read(dir, 'assets/icon.svg')).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none" ${label}>` +
        '<style>.o{stroke:#57534e}.of{fill:#57534e}@media (prefers-color-scheme:dark){.o{stroke:#a8a29e}.of{fill:#a8a29e}}</style>' +
        '<defs><linearGradient id="dg" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#f59e42"/><stop offset="1" stop-color="#e67e22"/></linearGradient></defs>' +
        `<g transform="translate(32 32) scale(.94) translate(-32 -31)"><ellipse ${ring} transform="rotate(-14 32 44)"/>` +
        '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>' +
        '<clipPath id="front"><rect x="0" y="44" width="64" height="40"/></clipPath>' +
        `<g transform="rotate(-14 32 44)"><ellipse ${ring} clip-path="url(#front)"/></g>` +
        '<circle cx="58.2" cy="37.47" r="4.6" fill="#f59e42" stroke="#292524" stroke-width="2"/></g></svg>\n',
    )
  })

  const MANIFEST = { name: 'addon-a', dominevo: { addons: [{ id: 'a' }] } }
  const EDITED = { name: 'addon-a', dominevo: { addons: [{ id: 'a', icon: 'assets/icon.svg' }] } }
  it.each([
    ['two spaces, LF, a final newline', '  ', '\n', '\n', ''],
    ['tabs, CRLF, a BOM', '\t', '\r\n', '\r\n', '\uFEFF'],
    ['four spaces, no final newline', '    ', '\n', '', ''],
  ])('keeps the format of package.json: %s', (_name, indent, eol, end, bom) => {
    const print = (value: unknown): string =>
      bom + JSON.stringify(value, null, indent).replaceAll('\n', eol) + end
    const dir = makeAddon()
    fs.writeFileSync(path.join(dir, 'package.json'), print(MANIFEST))
    install(dir)
    expect(read(dir, 'package.json')).toBe(print(EDITED))
  })

  it('keeps a list on one line, and one list per line', () => {
    const before = `{
  "name": "addon-a",
  "keywords": [
    "a"
  ],
  "files": ["dist", "a [b]"],
  "dominevo": {
    "addons": [
      {
        "id": "a"
      }
    ]
  }
}
`
    const dir = makeAddon()
    fs.writeFileSync(path.join(dir, 'package.json'), before)
    install(dir)
    expect(read(dir, 'package.json')).toBe(
      before
        .replace('"a [b]"]', '"a [b]", "assets"]')
        .replace('"id": "a"', '"id": "a",\n        "icon": "assets/icon.svg"'),
    )
  })

  it('says that package.json cannot be read, not that this is no addon', () => {
    const dir = makeAddon()
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": ')
    expect(() => install(dir)).toThrow(/package\.json is not valid JSON/)
  })

  it('leaves `files` alone when it already covers the asset', () => {
    const dir = makeAddon({ files: ['./assets/'] })
    install(dir)
    expect(manifestOf(dir)).toMatchObject({ files: ['./assets/'] })
  })

  it('asks which entry when the package has several', () => {
    const dir = makeAddon({ addons: [{ id: 'a' }, { id: 'b' }] })
    expect(() => install(dir)).toThrow(/a, b/)
    install(dir, { addonId: 'b' })
    expect(manifestOf(dir)).toMatchObject({
      dominevo: { addons: [{ id: 'a' }, { id: 'b', icon: 'assets/icon.svg' }] },
    })
  })

  it('writes nothing on a dry run and names the files', () => {
    const dir = makeAddon()
    const before = snapshot(dir)
    expect(install(dir, { dryRun: true }).filesWritten).toEqual(['assets/icon.svg', 'package.json'])
    expect(snapshot(dir)).toEqual(before)
  })
})

describe('install_icon into the app declaration', () => {
  it('replaces the glyph and touches nothing else in the file', () => {
    const dir = makeAddon({ sources: { 'src/app-source.ts': appSource(GLYPH) } })
    expect(install(dir, { target: 'app' })).toMatchObject({
      ok: true,
      filesWritten: ['assets/app-icon.svg', 'package.json', 'src/app-source.ts'],
    })
    expect(read(dir, 'src/app-source.ts')).toBe(appSource(IMAGE))
  })

  it('says which line to write when there are several declarations, or none', () => {
    const several = makeAddon({
      sources: { 'src/a.ts': appSource(GLYPH), 'src/b.ts': appSource(GLYPH) },
    })
    expect(install(several, { target: 'app' }).nextSteps[0]).toMatch(
      /src\/a\.ts, src\/b\.ts.*asset/,
    )
    expect(read(several, 'src/a.ts')).toBe(appSource(GLYPH))
    expect(install(makeAddon(), { target: 'app' }).nextSteps[0]).toContain(IMAGE)
  })

  it.each([
    ['a menu row in a file that knows AppDeclaration', `const row = { id: 'r', ${GLYPH} }`],
    ['a commented-out declaration', `/*\n${appSource(GLYPH)}*/`],
    [
      'a declaration another object spreads and overrides',
      `${appSource(GLYPH)}const b = { ...app, ${GLYPH} }`,
    ],
    ['a declaration in a string', `const sample = \`\n${appSource(GLYPH)}\``],
  ])('leaves %s alone and gives the step', (_name, code) => {
    const text = `// AppDeclaration\n${code}\n`
    const dir = makeAddon({ sources: { 'src/row.ts': text } })
    const result = install(dir, { target: 'app' })
    expect(read(dir, 'src/row.ts')).toBe(text)
    expect(result).toMatchObject({ ok: true, connected: false })
    expect(result.nextSteps[0]).toContain(IMAGE)
  })

  it('edits the declaration, not the same icon in a comment above it', () => {
    const comment = `// was: ${GLYPH}\n`
    const dir = makeAddon({ sources: { 'src/app.ts': comment + appSource(GLYPH) } })
    expect(install(dir, { target: 'app' }).connected).toBe(true)
    expect(read(dir, 'src/app.ts')).toBe(comment + appSource(IMAGE))
  })

  it.each([
    ['an icon that is not a plain literal', 'icon: pickIcon()'],
    ['an icon with a computed part', "icon: { kind: 'image', asset: ICON }"],
  ])('leaves %s to the author', (_name, icon) => {
    const dir = makeAddon({ sources: { 'src/app.ts': appSource(icon) } })
    const result = install(dir, { target: 'app', overwrite: true })
    expect(read(dir, 'src/app.ts')).toBe(appSource(icon))
    expect(result.connected).toBe(false)
    expect(result.nextSteps[0]).toMatch(/src\/app\.ts.*asset/)
  })

  it('does not guess when a source that mentions apps cannot be read', () => {
    const broken = `${appSource(GLYPH)}const = 1\n`
    const dir = makeAddon({ sources: { 'src/app.ts': appSource(GLYPH), 'src/b.ts': broken } })
    expect(install(dir, { target: 'app' })).toMatchObject({ ok: true, connected: false })
    expect(read(dir, 'src/app.ts')).toBe(appSource(GLYPH))
  })
})

describe('install_icon never replaces an icon unasked', () => {
  it.each([
    ['the file', { asset: 'assets/icon.svg' }, { 'assets/icon.svg': '<old/>' }, undefined],
    ['the manifest entry', {}, {}, 'assets/old.png'],
    [
      'the app image',
      { target: 'app' as const },
      { 'src/app.ts': appSource("icon: { kind: 'image', asset: 'assets/old.svg' }") },
      undefined,
    ],
  ])('%s', (_name, options, sources, icon) => {
    const dir = makeAddon({ sources, addons: [{ id: 'a', ...(icon ? { icon } : {}) }] })
    const before = snapshot(dir)
    const refused = install(dir, options)
    expect(refused.ok).toBe(false)
    expect(refused.findings.map((f) => f.code)).toEqual(['icon-exists'])
    expect(snapshot(dir)).toEqual(before)
    expect(install(dir, { ...options, overwrite: true }).ok).toBe(true)
    expect(snapshot(dir)).not.toEqual(before)
  })

  it('takes the same icon again, and asks for another one', () => {
    const dir = makeAddon()
    install(dir)
    expect(install(dir).ok).toBe(true)
    expect(install(dir, { svg: otherSvg }).ok).toBe(false)
  })
})

describe('install_icon undoes a half-done install', () => {
  // root ignores directory permissions, so there is no failure to undo.
  it.skipIf(process.getuid?.() === 0)('puts back what it wrote when a later file fails', () => {
    const dir = makeAddon({ sources: { 'src/app.ts': appSource(GLYPH) } })
    const before = snapshot(dir)
    fs.chmodSync(path.join(dir, 'src'), 0o500)
    try {
      expect(() => install(dir, { target: 'app' })).toThrow(/EACCES/)
    } finally {
      fs.chmodSync(path.join(dir, 'src'), 0o700)
    }
    expect(snapshot(dir)).toEqual(before)
    expect(fs.existsSync(path.join(dir, 'assets'))).toBe(false)
  })

  it('refuses a root that is itself a link, after the folder exists too', () => {
    const outside = tmp()
    const link = path.join(tmp(), 'link')
    fs.symlinkSync(outside, link)
    expect(() => writeAllInside(link, [{ path: 'assets/icon.svg', content: 'x' }])).toThrow(
      /leads outside/,
    )
    expect(fs.readdirSync(outside)).toEqual([])
  })
})

describe('install_icon stays inside the addon', () => {
  it('refuses a package.json that is a link', () => {
    const outside = path.join(tmp(), 'package.json')
    const dir = makeAddon()
    fs.renameSync(path.join(dir, 'package.json'), outside)
    fs.symlinkSync(outside, path.join(dir, 'package.json'))
    const before = fs.readFileSync(outside, 'utf8')
    expect(() => install(dir)).toThrow(/package\.json is a symbolic link/)
    expect(fs.readFileSync(outside, 'utf8')).toBe(before)
  })

  it.each([
    '../icon.svg',
    'assets/../../icon.svg',
    'assets/../icon.svg',
    '/etc/icon.svg',
    'assets\\icon.svg',
    'src/icon.svg',
    'assets/icon.html',
    'assets/.hidden/icon.svg',
  ])('refuses the asset path %s', (asset) => {
    const dir = makeAddon()
    const before = snapshot(dir)
    expect(() => install(dir, { asset })).toThrow(/asset must look like/)
    expect(snapshot(dir)).toEqual(before)
  })

  it.each([
    ['the assets directory', 'assets', true],
    ['the icon file', 'assets/icon.svg', false],
  ])('refuses a symbolic link as %s, even with overwrite', (_name, link, directory) => {
    const outside = tmp()
    const target = directory ? outside : path.join(outside, 'victim.svg')
    if (!directory) fs.writeFileSync(target, 'untouched')
    const dir = makeAddon()
    fs.mkdirSync(path.dirname(path.join(dir, link)), { recursive: true })
    fs.symlinkSync(target, path.join(dir, link))
    const before = snapshot(outside)
    expect(() => install(dir, { overwrite: true })).toThrow(/symbolic link/)
    expect(snapshot(outside)).toEqual(before)
    expect(manifestOf(dir)).toMatchObject({ files: ['dist'] })
  })

  it('does not edit a source file reached through a link', () => {
    const outside = tmp()
    fs.writeFileSync(path.join(outside, 'app.ts'), appSource(GLYPH))
    const dir = makeAddon()
    fs.symlinkSync(outside, path.join(dir, 'src'))
    install(dir, { target: 'app' })
    expect(read(outside, 'app.ts')).toBe(appSource(GLYPH))
  })

  it('refuses a directory that is not an addon, and a relative one', () => {
    expect(() => install(tmp())).toThrow(/not an addon/)
    expect(() => install('packages/addon-a')).toThrow(/absolute/)
  })

  it('writes nothing for an SVG that fails its check', () => {
    const dir = makeAddon()
    const before = snapshot(dir)
    const result = install(dir, { svg: svg.replace('<rect', '<script/><rect') })
    expect(result).toMatchObject({ ok: false, filesWritten: [] })
    expect(install(dir, { svg: svg.replace('#e67e22', '#00ff00') }).ok).toBe(false)
    expect(snapshot(dir)).toEqual(before)
  })
})
