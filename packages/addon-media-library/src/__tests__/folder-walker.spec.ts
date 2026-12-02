import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { walkFolder } from '../folder-walker.js'

describe('walkFolder', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dominevo-walk-'))
    mkdirSync(join(root, 'ok'))
    mkdirSync(join(root, 'locked'))
    writeFileSync(join(root, 'ok', 'a.mkv'), 'x')
    writeFileSync(join(root, 'locked', 'b.mkv'), 'x')
  })
  afterEach(() => {
    chmodSync(join(root, 'locked'), 0o755)
    rmSync(root, { recursive: true, force: true })
  })

  it('reports an unreadable subdirectory as incomplete, naming it and the error code', async () => {
    chmodSync(join(root, 'locked'), 0o000)
    const walked = await walkFolder(root)
    expect(walked.files.map((f) => f.path)).toEqual([join(root, 'ok', 'a.mkv')])
    expect(walked.complete).toBe(false)
    expect(walked.unreadable).toEqual([{ dir: join(root, 'locked'), reason: 'EACCES' }])
  })

  it('a fully readable tree is complete', async () => {
    const walked = await walkFolder(root)
    expect(walked.complete).toBe(true)
    expect(walked.files).toHaveLength(2)
  })
})
