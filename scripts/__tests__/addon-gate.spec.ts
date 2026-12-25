/**
 * `addon:gate` — the repo rules against an addon in its OWN repository
 * (planning#842 phase 3). A temp-dir fixture addon, a passing and a failing case
 * per check, and the registry / hub / tool runner all faked: no network.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { realDeps, runGate, renderGate, type GateDeps, type GateLine } from '../addon-gate.ts'
import {
  barrelImportFindings,
  castFindings,
  consoleFindings,
  hasUnreleasedEntry,
  leanAddonExports,
  linksIntoRoot,
  loggerTagFindings,
} from '../lib/addon-gate-checks.ts'
import {
  deriveRequires,
  floorOfRange,
  floorsOf,
  judgeRequiresServer,
  npmRegistryReader,
  parseNpmView,
  unreadableRanges,
  type ServerPins,
} from '../lib/addon-requires.ts'

const tmp: string[] = []
afterEach(() => {
  for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function dir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'))
  tmp.push(d)
  return d
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** The incident table: the first server pinning ui-library >= 0.1.11 is 0.1.25. */
const TABLE: readonly ServerPins[] = [
  { version: '0.1.11', pins: { '@dominevo/types': '0.1.7', '@dominevo/ui-library': '0.1.3' } },
  { version: '0.1.24', pins: { '@dominevo/types': '0.1.14', '@dominevo/ui-library': '0.1.10' } },
  { version: '0.1.25', pins: { '@dominevo/types': '0.1.15', '@dominevo/ui-library': '0.1.11' } },
  { version: '0.1.26', pins: { '@dominevo/types': '0.1.19', '@dominevo/ui-library': '0.1.13' } },
  { version: '0.2.0-rc.1', pins: { '@dominevo/types': '9.9.9', '@dominevo/ui-library': '9.9.9' } },
]

const GOOD_MANIFEST = {
  name: '@example/addon-x',
  version: '0.0.1',
  dominevo: {
    addons: [{ id: 'x', entry: 'dist/index.js' }],
    requires: { server: '>=0.1.25' },
  },
  devDependencies: { '@dominevo/ui-library': '^0.1.11' },
}

function fixture(overrides: { manifest?: unknown } = {}): string {
  const root = dir()
  write(path.join(root, 'package.json'), JSON.stringify(overrides.manifest ?? GOOD_MANIFEST))
  write(path.join(root, 'src/addon.ts'), 'export const a = 1\n')
  write(path.join(root, 'i18n/en.json'), '{"a":"A {{n}}"}')
  write(path.join(root, 'i18n/it.json'), '{"a":"A {{n}}"}')
  write(path.join(root, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n- Added x\n')
  return root
}

function deps(over: Partial<GateDeps> = {}): GateDeps {
  return {
    registry: { serverReleases: async () => TABLE },
    hubVersion: undefined,
    runTool: () => ({ status: 0, output: '' }),
    packagesDir: path.join(dir(), 'packages'),
    leanExports: new Map([['BaseAddon', '@dominevo/types/addon']]),
    srcChanged: () => true,
    ...over,
  }
}

function line(gate: readonly GateLine[], part: string): GateLine {
  const found = gate.find((g) => g.name.includes(part))
  if (found === undefined) throw new Error(`no gate line containing "${part}"`)
  return found
}

describe('the whole gate on a clean fixture', () => {
  it('passes every check it can run and renders one line each', async () => {
    const root = fixture()
    const gate = await runGate(root, undefined, deps())
    expect(gate.filter((g) => g.status === 'FAIL')).toEqual([])
    expect(line(gate, 'dist footprint').status).toBe('skip')
    expect(line(gate, 'target hub').status).toBe('skip')
    expect(renderGate(gate)).toContain('all checks passed')
  })
})

describe('requires derived from what the addon uses', () => {
  it('a ui-library floor of 0.1.11 does NOT allow server 0.1.11 (the incident)', () => {
    const floors = floorsOf({ devDependencies: { '@dominevo/ui-library': '^0.1.11' } })
    const derived = deriveRequires(floors, TABLE)
    expect(derived.lowestServer).toBe('0.1.25')
    const verdict = judgeRequiresServer('>=0.1.11', derived)
    expect(verdict.status).toBe('fail')
    expect(verdict.lines.join('\n')).toContain('@dominevo/ui-library >=0.1.11')
    expect(verdict.lines.join('\n')).toContain('first ships in @dominevo/server 0.1.25')
    expect(verdict.lines.join('\n')).toContain('">=0.1.25"')
    expect(judgeRequiresServer('>=0.1.25', derived).status).toBe('pass')
  })

  it('takes the highest floor over types, ui-library and the declared admin UI', () => {
    const floors = floorsOf({
      peerDependencies: { '@dominevo/types': '>=0.1.19', '@dominevo/ui-library': '*' },
      devDependencies: { '@dominevo/ui-library': '^0.1.11' },
    })
    expect(floors.map((f) => `${f.packageName}@${f.version}:${f.source}`)).toEqual([
      '@dominevo/types@0.1.19:peerDependencies',
      '@dominevo/ui-library@0.1.11:devDependencies',
    ])
    expect(deriveRequires(floors, TABLE).lowestServer).toBe('0.1.26')
  })

  it('never offers a prerelease and leaves a floor no release ships out, naming it', () => {
    const floors = floorsOf({ devDependencies: { '@dominevo/types': '^9.0.0' } })
    const derived = deriveRequires(floors, TABLE)
    expect(derived.lowestServer).toBeNull()
    const verdict = judgeRequiresServer('>=0.1.25', derived)
    expect(verdict.status).toBe('fail')
    expect(verdict.lines.join('\n')).toContain(
      'no published @dominevo/server ships @dominevo/types >=9.0.0',
    )
  })

  it('one unshipped floor beside a verifiable one is a FAIL, never a pass', () => {
    const floors = floorsOf({
      peerDependencies: { '@dominevo/types': '>=0.1.19', '@dominevo/ui-library': '>=9.0.0' },
    })
    const derived = deriveRequires(floors, TABLE)
    expect(derived.lowestServer).not.toBeNull()
    const verdict = judgeRequiresServer(`>=${derived.lowestServer}`, derived)
    expect(verdict.status).toBe('fail')
    expect(verdict.lines.join('\n')).toContain('@dominevo/ui-library >=9.0.0 yet')
  })

  it('the peer range is the floor; a devDependency only when the peer names no version', () => {
    const peer = floorsOf({
      peerDependencies: { '@dominevo/ui-library': '>=0.1.5' },
      devDependencies: { '@dominevo/ui-library': '^0.1.30' },
    })
    expect(peer.map((f) => `${f.version}:${f.source}`)).toEqual(['0.1.5:peerDependencies'])
    const star = floorsOf({
      peerDependencies: { '@dominevo/ui-library': '*' },
      dependencies: { '@dominevo/ui-library': '^0.1.7' },
      devDependencies: { '@dominevo/ui-library': '^0.1.30' },
    })
    expect(star.map((f) => `${f.version}:${f.source}`)).toEqual(['0.1.7:dependencies'])
  })

  it('a prerelease floor stays a prerelease, and a range with no version is named, not dropped', () => {
    expect(floorOfRange('^0.1.11-rc.1')).toBe('0.1.11-rc.1')
    expect(floorsOf({ peerDependencies: { '@dominevo/types': '>=0.1.19-rc.1' } })[0]?.version).toBe(
      '0.1.19-rc.1',
    )
    const manifest = {
      peerDependencies: { '@dominevo/ui-library': '^0.1', '@dominevo/types': '*' },
    }
    const notes = unreadableRanges(manifest)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('@dominevo/ui-library "^0.1"')
    const derived = deriveRequires(floorsOf(manifest), TABLE, notes)
    expect(judgeRequiresServer('>=0.1.1', derived).lines.join('\n')).toContain('"^0.1"')
  })

  it('a registry read that times out reaches the FAIL path', async () => {
    const reader = npmRegistryReader(() => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync npm ETIMEDOUT'),
    }))
    await expect(reader.serverReleases()).rejects.toThrow('ETIMEDOUT')
    const gate = await runGate(fixture(), undefined, deps({ registry: reader }))
    const l = line(gate, 'requires.server covers')
    expect(l.status).toBe('FAIL')
    expect(l.details.join()).toContain('ETIMEDOUT')
  })

  it('a missing requires.server fails; an addon with no framework floor skips', () => {
    expect(judgeRequiresServer(undefined, deriveRequires([], TABLE)).status).toBe('fail')
    expect(judgeRequiresServer('>=0.1.1', deriveRequires([], TABLE)).status).toBe('skip')
  })

  it('floorOfRange reads the lowest version of a range, none for a star', () => {
    expect(floorOfRange('^0.1.11')).toBe('0.1.11')
    expect(floorOfRange('>=0.1.14')).toBe('0.1.14')
    expect(floorOfRange('*')).toBeNull()
  })

  it('parses the npm view rows, one object or an array', () => {
    const rows = parseNpmView(
      JSON.stringify([{ version: '1.0.0', 'dependencies.@dominevo/types': '0.1.2' }]),
    )
    expect(rows).toEqual([{ version: '1.0.0', pins: { '@dominevo/types': '0.1.2' } }])
    expect(parseNpmView(JSON.stringify({ version: '1.0.1' }))).toEqual([
      { version: '1.0.1', pins: {} },
    ])
  })

  it('the gate FAILs on a lowered requires.server and passes the derived one', async () => {
    const low = fixture({
      manifest: {
        ...GOOD_MANIFEST,
        dominevo: { ...GOOD_MANIFEST.dominevo, requires: { server: '>=0.1.11' } },
      },
    })
    const bad = line(await runGate(low, undefined, deps()), 'requires.server covers')
    expect(bad.status).toBe('FAIL')
    expect(bad.details.join('\n')).toContain('>=0.1.25')
    const ok = line(await runGate(fixture(), undefined, deps()), 'requires.server covers')
    expect(ok.status).toBe('pass')
  })

  it('an unreadable registry is a FAIL, never a pass', async () => {
    const gate = await runGate(
      fixture(),
      undefined,
      deps({
        registry: {
          serverReleases: async () => {
            throw new Error('offline')
          },
        },
      }),
    )
    const l = line(gate, 'requires.server covers')
    expect(l.status).toBe('FAIL')
    expect(l.details.join()).toContain('offline')
  })
})

describe('--hub', () => {
  it('fails when the hub server is below requires.server, names both', async () => {
    const gate = await runGate(
      fixture(),
      'https://hub.example:4443',
      deps({ hubVersion: async () => '0.1.20' }),
    )
    const l = line(gate, 'target hub')
    expect(l.status).toBe('FAIL')
    expect(l.details[0]).toBe('this hub cannot install the addon: hub 0.1.20 < requires 0.1.25')
  })

  it('passes at or above, and a failed read is a FAIL', async () => {
    const ok = await runGate(
      fixture(),
      'https://hub.example:4443',
      deps({ hubVersion: async () => '0.1.29' }),
    )
    expect(line(ok, 'target hub').status).toBe('pass')
    const unread = await runGate(
      fixture(),
      'https://hub.example:4443',
      deps({
        hubVersion: async () => {
          throw new Error('Not logged in')
        },
      }),
    )
    expect(line(unread, 'target hub').status).toBe('FAIL')
  })
})

describe('manifest', () => {
  it('refuses a missing dominevo.requires.server', async () => {
    const noRequires = fixture({
      manifest: { name: 'x', dominevo: { addons: [{ id: 'x', entry: 'dist/i.js' }] } },
    })
    const l = line(await runGate(noRequires, undefined, deps()), 'manifest key')
    expect(l.status).toBe('FAIL')
    expect(l.details.join()).toContain('requires.server')
  })
})

describe('secrets (reusing the repo guards)', () => {
  it('fails an undeclared credential field, a raw read and a client secret; passes a declared one', async () => {
    const bad = fixture()
    write(path.join(bad, 'src/schema.ts'), 'export const s = z.object({ apiToken: z.string() })\n')
    write(
      path.join(bad, 'src/addon.ts'),
      'class A { async initialize(context) { const s = context.settings } }\n',
    )
    write(
      path.join(bad, 'src/oauth.ts'),
      `export const x = { client_secret: "${'a'.repeat(30)}" }\n`,
    )
    const l = line(await runGate(bad, undefined, deps()), 'secret fields')
    expect(l.status).toBe('FAIL')
    const text = l.details.join('\n')
    expect(text).toContain('apiToken')
    expect(text).toContain('context-bypass')
    expect(text).toContain('client-secret')
    expect(text).not.toContain('aaaaaaaa')
    const good = fixture()
    write(
      path.join(good, 'src/schema.ts'),
      'export const s = z.object({ apiToken: z.string().meta({ secret: true }) })\n',
    )
    expect(line(await runGate(good, undefined, deps()), 'secret fields').status).toBe('pass')
  })
})

describe('casts, console, logger tags, barrel imports', () => {
  it('casts: as any, as unknown as, as never fail; as const and a plain as pass', () => {
    const bad = [
      'const a = x as any',
      'const b = y as unknown as Foo',
      'const c = z as never',
    ].join('\n')
    expect(castFindings('a.ts', bad).map((f) => f.line)).toEqual([1, 2, 3])
    expect(castFindings('a.ts', 'const a = [1] as const\nconst b = y as Foo\n')).toEqual([])
  })

  it('console: any console.* fails; a logger call passes', () => {
    expect(consoleFindings('a.ts', 'console.log(1)\nconsole.error(2)\n')).toHaveLength(2)
    expect(consoleFindings('a.ts', 'this.logger.info("x")\n')).toEqual([])
  })

  it('logger tags: deviceId in the arguments needs tags: { deviceId }', () => {
    const bad = 'logger.info(`device ${deviceId} up`)\nthis.logger.warn("x", { deviceId })\n'
    expect(loggerTagFindings('a.ts', bad).map((f) => f.line)).toEqual([1, 2])
    const good =
      'logger.info(`device ${deviceId} up`, { tags: { deviceId } })\nlogger.info("no device here")\n'
    expect(loggerTagFindings('a.ts', good)).toEqual([])
  })

  it('barrel: a capability with an entry of its own is told that entry', () => {
    const bad = "import { notificationSourceCapability } from '@dominevo/types'\n"
    const [found] = barrelImportFindings('a.ts', bad, realDeps().leanExports)
    expect(found?.message).toContain("'@dominevo/types/notification-source'")
  })

  it('barrel: a value import of BaseAddon / a capability names the subpath; types pass', () => {
    const lean = new Map([['BaseAddon', '@dominevo/types/addon']])
    const bad = "import { BaseAddon, type Foo, adminUiCapability } from '@dominevo/types'\n"
    const found = barrelImportFindings('a.ts', bad, lean)
    expect(found).toHaveLength(2)
    expect(found[0]?.message).toContain("'@dominevo/types/addon'")
    expect(found[1]?.message).toContain('no lean subpath')
    expect(
      barrelImportFindings('a.ts', "import type { BaseAddon } from '@dominevo/types'\n", lean),
    ).toEqual([])
    expect(
      barrelImportFindings('a.ts', "import { BaseAddon } from '@dominevo/types/addon'\n", lean),
    ).toEqual([])
    expect(leanAddonExports("export { BaseAddon, type X as Y } from './b.js'\n").has('Y')).toBe(
      true,
    )
  })

  it('the gate runs them over src and skips test files', async () => {
    const root = fixture()
    write(path.join(root, 'src/bad.ts'), 'console.log(1)\nexport const a = (1 as any)\n')
    write(path.join(root, 'src/__tests__/t.spec.ts'), 'console.log(1)\n')
    const gate = await runGate(root, undefined, deps())
    expect(line(gate, 'no console').details).toEqual([
      'src/bad.ts:1 console.log — log through the injected IScopedLogger',
    ])
    expect(line(gate, 'casts').status).toBe('FAIL')
  })
})

describe('delegated tools', () => {
  it('ui:check and format and footprint report the tool verdict; footprint skips without dist', async () => {
    const root = fixture()
    const failing = deps({
      runTool: (args) =>
        args[0] === 'biome'
          ? { status: 1, output: `${root}/src/addon.ts format ━━━━\n` }
          : { status: 1, output: 'src/Page.tsx:3  raw-hex  use a token\n' },
    })
    const gate = await runGate(root, undefined, failing)
    expect(line(gate, 'ui:check').details).toEqual(['src/Page.tsx:3  raw-hex  use a token'])
    expect(line(gate, 'format').status).toBe('FAIL')
    expect(line(gate, 'dist footprint').status).toBe('skip')
    write(path.join(root, 'dist/index.js'), 'x')
    const withDist = await runGate(root, undefined, failing)
    expect(line(withDist, 'dist footprint').status).toBe('FAIL')
    expect((await runGate(root, undefined, deps())).every((g) => g.status !== 'FAIL')).toBe(true)
  })
})

describe('i18n parity', () => {
  it('fails a key present in one language only and a placeholder drift; skips with no catalog', async () => {
    const root = fixture()
    write(path.join(root, 'i18n/it.json'), '{"a":"A","b":"B"}')
    const l = line(await runGate(root, undefined, deps()), 'i18n parity')
    expect(l.status).toBe('FAIL')
    expect(l.details.join('\n')).toContain('b: missing in en')
    expect(l.details.join('\n')).toContain('a: placeholders')
    fs.rmSync(path.join(root, 'i18n'), { recursive: true })
    expect(line(await runGate(root, undefined, deps()), 'i18n parity').status).toBe('skip')
  })
})

describe('changelog', () => {
  it('fails when src changed and [Unreleased] is empty; passes when unchanged or filled; skips outside git', async () => {
    const root = fixture()
    write(
      path.join(root, 'CHANGELOG.md'),
      '# Changelog\n\n## [Unreleased]\n\n## [0.0.1] - 2026-01-01\n\n- old\n',
    )
    expect(hasUnreleasedEntry(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'))).toBe(false)
    expect(line(await runGate(root, undefined, deps()), 'changelog').status).toBe('FAIL')
    expect(
      line(await runGate(root, undefined, deps({ srcChanged: () => false })), 'changelog').status,
    ).toBe('pass')
    expect(
      line(await runGate(root, undefined, deps({ srcChanged: () => null })), 'changelog').status,
    ).toBe('skip')
    expect(line(await runGate(fixture(), undefined, deps()), 'changelog').status).toBe('pass')
  })
})

describe('no link from packages/ into the addon', () => {
  it('fails a symlink (top level or one level down) that resolves into the root', async () => {
    const root = fixture()
    const packages = path.join(dir(), 'packages')
    fs.mkdirSync(path.join(packages, 'addon-y'), { recursive: true })
    fs.symlinkSync(root, path.join(packages, 'addon-x'))
    fs.symlinkSync(path.join(root, 'src'), path.join(packages, 'addon-y', 'inner'))
    expect(
      linksIntoRoot(packages, root)
        .map((p) => path.relative(packages, p))
        .toSorted(),
    ).toEqual(['addon-x', 'addon-y/inner'])
    const l = line(await runGate(root, undefined, deps({ packagesDir: packages })), 'no link')
    expect(l.status).toBe('FAIL')
    fs.rmSync(path.join(packages, 'addon-x'))
    fs.rmSync(path.join(packages, 'addon-y', 'inner'))
    expect(
      line(await runGate(root, undefined, deps({ packagesDir: packages })), 'no link').status,
    ).toBe('pass')
  })
})
