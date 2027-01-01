/**
 * The application key a published addon carries: written from the CI secret into the built package,
 * only when that package is published, and never printed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = resolve(__dirname, '../ci/write-app-keys.mjs')
const REPO = resolve(__dirname, '../..')
const KEY = 'KEY-abc-123-secret'
const PACKAGE = 'packages/addon-media-library'

describe('write-app-keys', () => {
  let root: string
  let file: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dominevo-write-app-keys-'))
    mkdirSync(join(root, PACKAGE, 'dist'), { recursive: true })
    file = join(root, PACKAGE, 'dist', 'app-keys.json')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const run = (env: Record<string, string>) => {
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: root,
      env: { PATH: process.env['PATH'] ?? '', ...env },
      encoding: 'utf8',
    })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  }
  const published = { PUBLISH_PACKAGES: `packages/types,${PACKAGE}` }

  it('writes the key into the built package and never prints it', () => {
    const { status, output } = run({ ...published, OPENSUBTITLES_APP_KEY: KEY })
    expect(status).toBe(0)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ opensubtitles: KEY })
    expect(output).not.toContain(KEY)
  })

  it('fails, naming the secret, when the package is published without it', () => {
    const { status, output } = run(published)
    expect(status).toBe(1)
    expect(output).toContain('OPENSUBTITLES_APP_KEY')
    expect(existsSync(file)).toBe(false)
  })

  it('a dry run without the secret publishes nothing, so it only says so', () => {
    const { status, output } = run({ ...published, DRY_RUN: 'true' })
    expect(status).toBe(0)
    expect(output).toContain('OPENSUBTITLES_APP_KEY')
  })

  it('does nothing when the package is not in the publish set', () => {
    expect(run({ PUBLISH_PACKAGES: 'packages/types' }).status).toBe(0)
    expect(existsSync(file)).toBe(false)
  })

  it('fails when the package was not built', () => {
    rmSync(join(root, PACKAGE, 'dist'), { recursive: true })
    const { status, output } = run({ ...published, OPENSUBTITLES_APP_KEY: KEY })
    expect(status).toBe(1)
    expect(output).not.toContain(KEY)
  })

  it('the file is never committed', () => {
    const ignored = execFileSync('git', ['check-ignore', `${PACKAGE}/dist/app-keys.json`], {
      cwd: REPO,
      encoding: 'utf8',
    })
    expect(ignored.trim()).toBe(`${PACKAGE}/dist/app-keys.json`)
  })

  it('runs in the publish workflow between the build and the output comparison, alone with the secret', () => {
    const workflow = readFileSync(join(REPO, '.github/workflows/publish-packages.yml'), 'utf8')
    const at = (text: string) => workflow.indexOf(text)
    const step = at('node scripts/ci/write-app-keys.mjs')
    expect(step).toBeGreaterThan(at('- name: Build all packages'))
    expect(step).toBeLessThan(at('- name: Drop bundlers whose built output is unchanged'))
    expect(workflow.match(/secrets\.OPENSUBTITLES_APP_KEY/g)).toHaveLength(1)
  })
})
