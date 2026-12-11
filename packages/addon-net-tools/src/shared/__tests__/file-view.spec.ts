import { describe, expect, it } from 'vitest'
import {
  entryPath,
  fileInfoOf,
  firstFailure,
  folderCountOf,
  nextFileSort,
  rowAction,
  sortFiles,
  stepTone,
  testVerdict,
  type FileLike,
  type TestStepLike,
} from '../file-view.js'

const folder = (name: string, modifiedAt: number | null = null): FileLike => ({
  name,
  kind: 'folder',
  size: null,
  modifiedAt,
})
const file = (name: string, size: number | null, modifiedAt: number | null = null): FileLike => ({
  name,
  kind: 'file',
  size,
  modifiedAt,
})
const names = (rows: readonly FileLike[]): string[] => rows.map((r) => r.name)

const ROWS = [file('b.txt', 20, 5), folder('zeta', 1), file('a.txt', 300, 9), folder('alpha', 7)]

describe('sortFiles', () => {
  it('keeps folders first in BOTH directions of every column', () => {
    for (const key of ['name', 'size', 'modified'] as const) {
      for (const dir of ['asc', 'desc'] as const) {
        const sorted = sortFiles(ROWS, { key, dir })
        expect(sorted.map((r) => r.kind)).toEqual(['folder', 'folder', 'file', 'file'])
      }
    }
  })

  it('orders each group by the column and direction', () => {
    expect(names(sortFiles(ROWS, { key: 'name', dir: 'desc' }))).toEqual([
      'zeta',
      'alpha',
      'b.txt',
      'a.txt',
    ])
    expect(names(sortFiles(ROWS, { key: 'size', dir: 'desc' }))).toEqual([
      'alpha',
      'zeta',
      'a.txt',
      'b.txt',
    ])
    expect(names(sortFiles(ROWS, { key: 'modified', dir: 'asc' }))).toEqual([
      'zeta',
      'alpha',
      'b.txt',
      'a.txt',
    ])
  })

  it('puts a size or time the server did not give after the known ones, either direction', () => {
    const rows = [file('x', null), file('y', 5), file('z', 9)]
    expect(names(sortFiles(rows, { key: 'size', dir: 'asc' }))).toEqual(['y', 'z', 'x'])
    expect(names(sortFiles(rows, { key: 'size', dir: 'desc' }))).toEqual(['z', 'y', 'x'])
  })

  it('does not change its input', () => {
    const before = names(ROWS)
    sortFiles(ROWS, { key: 'size', dir: 'desc' })
    expect(names(ROWS)).toEqual(before)
  })
})

describe('nextFileSort', () => {
  it('flips the direction on the same key and starts another key ascending', () => {
    expect(nextFileSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' })
    expect(nextFileSort({ key: 'name', dir: 'desc' }, 'size')).toEqual({ key: 'size', dir: 'asc' })
  })
})

describe('rowAction', () => {
  it('opens a folder, downloads a file where it can, and otherwise shows its info', () => {
    expect(rowAction(folder('d'), false)).toBe('open-folder')
    expect(rowAction(file('f', 1), true)).toBe('download')
    expect(rowAction(file('f', 1), false)).toBe('info')
    expect(rowAction({ ...file('l', null), kind: 'link' }, true)).toBe('info')
  })
})

describe('fileInfoOf', () => {
  it('derives the full share path and keeps what the listing did not say unknown', () => {
    expect(entryPath('a/b', 'c.txt')).toBe('/a/b/c.txt')
    expect(entryPath('', 'c.txt')).toBe('/c.txt')
    expect(fileInfoOf(file('c.txt', 12, 99), 'a')).toEqual({
      name: 'c.txt',
      path: '/a/c.txt',
      kind: 'file',
      size: 12,
      modifiedAt: 99,
      permissions: null,
    })
  })

  it('never reports a size for a folder and carries the permissions when the listing has them', () => {
    const info = fileInfoOf({ ...folder('d'), size: 4096, permissions: 'rwxr-xr-x' }, '')
    expect(info.size).toBeNull()
    expect(info.permissions).toBe('rwxr-xr-x')
  })
})

describe('folderCountOf', () => {
  it('counts a listed folder, an empty one as 0, and names a refusal instead of counting 0', () => {
    expect(folderCountOf({ kind: 'listed', entries: [1, 2, 3] })).toEqual({
      state: 'counted',
      items: 3,
    })
    expect(folderCountOf({ kind: 'listed', entries: [] })).toEqual({ state: 'counted', items: 0 })
    expect(folderCountOf({ kind: 'refused', reason: 'sign-in-failed' })).toEqual({
      state: 'refused',
      reason: 'sign-in-failed',
    })
  })
})

const step = (
  id: TestStepLike['step'],
  outcome: TestStepLike['outcome'],
  reason: string | null = null,
): TestStepLike => ({ step: id, outcome, reason, detail: null })

describe('connection test reading', () => {
  it('tones each step and reads the whole test as passed, needs attention or failed', () => {
    expect(stepTone(step('reach', 'ok'))).toBe('success')
    expect(stepTone(step('host-key', 'failed', 'host-key-unknown'))).toBe('warning')
    expect(stepTone(step('host-key', 'failed', 'host-key-changed'))).toBe('danger')
    expect(stepTone(step('sign-in', 'skipped', 'earlier-step-failed'))).toBe('muted')

    const passed = [step('reach', 'ok'), step('host-key', 'ok'), step('sign-in', 'ok')]
    expect(testVerdict(passed)).toBe('passed')
    const unconfirmed = [
      step('reach', 'ok'),
      step('host-key', 'failed', 'host-key-unknown'),
      step('sign-in', 'skipped', 'host-key-unknown'),
    ]
    expect(testVerdict(unconfirmed)).toBe('needs-attention')
    const changed = [
      step('reach', 'ok'),
      step('host-key', 'failed', 'host-key-changed'),
      step('sign-in', 'skipped', 'host-key-changed'),
    ]
    expect(testVerdict(changed)).toBe('failed')
    expect(firstFailure(changed)?.step).toBe('host-key')
    expect(firstFailure(passed)).toBeNull()
  })
})
