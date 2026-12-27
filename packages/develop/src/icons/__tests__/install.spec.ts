import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installIcon, type InstallIconOptions } from '../install.js'
import { assembleIcon } from '../kit.js'
import { parseIcon } from '../parse.js'

const body = (x: number): string =>
  `<rect x="${x}" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>`
const svg = assembleIcon({ label: 'Sample', body: body(14) })
const otherSvg = assembleIcon({ label: 'Sample', body: body(12) })

const GLYPH = "icon: { kind: 'glyph', name: 'layout-dashboard' }"
const IMAGE = "icon: { kind: 'image', asset: 'assets/app-icon.svg' }"
const appSource = (icon: string): string =>
  `import type { AppDeclaration } from '@dominevo/types'\nexport const app: AppDeclaration = {\n  id: 'a',\n  ${icon},\n}\n`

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
    expect(parseIcon(read(dir, 'assets/icon.svg'))).toEqual(parseIcon(svg))
    expect(manifestOf(dir)).toEqual({
      name: 'addon-a',
      files: ['dist', 'assets'],
      dominevo: { addons: [{ id: 'a', custom: 'kept', icon: 'assets/icon.svg' }] },
      after: 'kept',
    })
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

  it('does not take another kind of icon for the app icon', () => {
    const text = `const row = { ${GLYPH} }\n`
    const dir = makeAddon({ sources: { 'src/row.ts': text } })
    install(dir, { target: 'app' })
    expect(read(dir, 'src/row.ts')).toBe(text)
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

describe('install_icon stays inside the addon', () => {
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
