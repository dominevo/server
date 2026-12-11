import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { foreignWorkspaceLinks } from '../check-worktree-links.mjs'

describe('worktree @dominevo link check', () => {
  let base: string
  let wt: string
  let main: string
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'wt-links-')))
    wt = join(base, 'wt')
    main = join(base, 'main')
    mkdirSync(wt)
    mkdirSync(main)
    writeFileSync(join(wt, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }))
    for (const root of [wt, main]) {
      mkdirSync(join(root, 'packages/types/dist'), { recursive: true })
      writeFileSync(
        join(root, 'packages/types/package.json'),
        JSON.stringify({ name: '@dominevo/types', scripts: { build: 'x' } }),
      )
    }
    mkdirSync(join(wt, 'packages/app'), { recursive: true })
    writeFileSync(join(wt, 'packages/app/package.json'), JSON.stringify({ name: 'app' }))
    mkdirSync(join(wt, 'node_modules/@dominevo'), { recursive: true })
    mkdirSync(join(wt, 'packages/app/node_modules/@dominevo'), { recursive: true })
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('passes when root and per-package links resolve to the worktree', () => {
    symlinkSync(join(wt, 'packages/types'), join(wt, 'node_modules/@dominevo/types'))
    symlinkSync(join(wt, 'packages/types'), join(wt, 'packages/app/node_modules/@dominevo/types'))
    expect(foreignWorkspaceLinks(wt, [])).toEqual([])
  })

  it('names a per-package link that points at the main clone', () => {
    symlinkSync(join(wt, 'packages/types'), join(wt, 'node_modules/@dominevo/types'))
    symlinkSync(join(main, 'packages/types'), join(wt, 'packages/app/node_modules/@dominevo/types'))
    const bad = foreignWorkspaceLinks(wt, [])
    expect(bad).toHaveLength(1)
    expect(bad[0].link).toBe(join(wt, 'packages/app/node_modules/@dominevo/types'))
    expect(bad[0].target).toBe(join(main, 'packages/types'))
  })

  it('lets an unbuilt, unchanged package point at main, but not a changed one', () => {
    rmSync(join(wt, 'packages/types/dist'), { recursive: true })
    symlinkSync(join(main, 'packages/types'), join(wt, 'node_modules/@dominevo/types'))
    expect(foreignWorkspaceLinks(wt, [])).toEqual([])
    expect(foreignWorkspaceLinks(wt, ['packages/types/src/x.ts'])).toHaveLength(1)
  })
})
