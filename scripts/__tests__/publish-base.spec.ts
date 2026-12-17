import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { changedSincePublish, unpublishedPackages } from '../ci/publish-base.mjs'

interface PackageChange {
  readonly dir: string
  readonly base: string | null
  readonly files: readonly string[]
}
interface Result {
  readonly files: readonly string[]
  readonly packages: readonly PackageChange[]
}

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const g = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim()

let repo = ''

function write(rel: string, text: string): void {
  mkdirSync(join(repo, rel, '..'), { recursive: true })
  writeFileSync(join(repo, rel), text)
}
function commit(message: string): void {
  g(repo, 'add', '-A')
  g(repo, 'commit', '--quiet', '-m', message)
}
/** What the workflow does: bump only the packages it published, commit, tag. */
function publish(dirs: readonly string[], tag: string): void {
  for (const dir of dirs) write(`${dir}/package.json`, JSON.stringify({ name: dir, version: tag }))
  commit('chore: publish packages (patch) [skip ci]')
  g(repo, 'tag', '-a', tag, '-m', tag)
}
const pending = (): string[] =>
  unpublishedPackages(changedSincePublish({ root: repo }) as Result).map((p: PackageChange) => p.dir)

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'publish-base-')))
  g(repo, 'init', '--quiet', '--initial-branch=main')
  g(repo, 'config', 'user.email', 't@example.com')
  g(repo, 'config', 'user.name', 't')
  for (const dir of ['packages/a', 'packages/b'])
    write(`${dir}/package.json`, JSON.stringify({ name: dir, version: '1.0.0' }))
  write('packages/a/src/x.ts', '1')
  write('packages/b/src/x.ts', '1')
  commit('init')
  publish(['packages/a', 'packages/b'], 'publish-20260101-000001')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe('publish-base (planning#1328)', () => {
  it('a forced publish of one package does not hide another package changed before it', () => {
    write('packages/a/src/x.ts', '2') // a changed, never published
    write('packages/b/src/x.ts', '2')
    commit('feat: both change')
    publish(['packages/b'], 'publish-20260101-000002') // forced run: only b, newest tag moves
    expect(pending()).toEqual(['packages/a'])
  })

  it('a package is clean again once its own bump commit lands', () => {
    write('packages/a/src/x.ts', '2')
    commit('feat: a')
    publish(['packages/a'], 'publish-20260101-000002')
    expect(pending()).toEqual([])
  })

  it('a package never published has every file changed', () => {
    write('packages/c/package.json', JSON.stringify({ name: 'c', version: '0.0.1' }))
    write('packages/c/src/x.ts', '1')
    commit('feat: new package c')
    const result = changedSincePublish({ root: repo }) as Result
    const c = result.packages.find((p) => p.dir === 'packages/c')
    expect(c?.base).toBeNull()
    expect(c?.files).toEqual(['packages/c/package.json', 'packages/c/src/x.ts'])
  })

  it('files outside every package still use the newest tag', () => {
    write('tools/build.ts', '1')
    commit('chore: tooling')
    expect((changedSincePublish({ root: repo }) as Result).files).toEqual(['tools/build.ts'])
  })

  it('a package whose only changes are changelog, readme or specs is not selected', () => {
    write('packages/a/CHANGELOG.md', '# x')
    write('packages/a/README.md', 'x')
    write('packages/a/src/__tests__/x.spec.ts', 'x')
    commit('docs: a notes only')
    expect(pending()).toEqual([])
    write('packages/a/src/x.ts', '3')
    commit('feat: a')
    expect(pending()).toEqual(['packages/a'])
  })
})
