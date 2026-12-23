import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AddonSwapRestoreFailedError,
  recoverInterruptedSwaps,
  type SwapIntent,
  swapAddonDir,
} from '../addon-dir-swap.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

function tree(dir: string, version: string): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }))
}
function version(dir: string): string | null {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'))
    return typeof raw === 'object' && raw !== null && 'version' in raw ? String(raw.version) : null
  } catch {
    return null
  }
}

describe('swapAddonDir', () => {
  let root: string
  let live: string
  let staged: string
  let aside: string
  let journals: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-'))
    live = path.join(root, 'addons', '@scope', 'x')
    staged = path.join(root, 'addons', '.staging', 'x')
    aside = path.join(root, 'addons', '.backups', 'x')
    journals = path.join(root, 'addons', '.swaps')
    tree(live, '1')
    tree(staged, '2')
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function killedJournal(intent: SwapIntent): void {
    // The kill: the first rename landed, the second never ran, nothing restored.
    fs.mkdirSync(journals, { recursive: true })
    fs.writeFileSync(
      path.join(journals, 'killed.json'),
      JSON.stringify({ liveDir: live, stagedDir: staged, asideDir: aside, intent }),
    )
    fs.mkdirSync(path.dirname(aside), { recursive: true })
    fs.renameSync(live, aside)
  }

  it('puts the new copy in place and keeps the old aside', () => {
    swapAddonDir({ liveDir: live, stagedDir: staged, asideDir: aside, journalDir: journals })
    expect(version(live)).toBe('2')
    expect(version(aside)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('puts the old copy back when the second rename fails', () => {
    const rename = (from: string, to: string): void => {
      if (from === staged) throw new Error('boom')
      fs.renameSync(from, to)
    }
    expect(() =>
      swapAddonDir({
        liveDir: live,
        stagedDir: staged,
        asideDir: aside,
        journalDir: journals,
        rename,
      }),
    ).toThrow('boom')
    expect(version(live)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('keeps the journal and says so when the old copy cannot be put back either', () => {
    const rename = (from: string, to: string): void => {
      if (from === staged || from === aside) throw new Error('disk gone')
      fs.renameSync(from, to)
    }
    expect(() =>
      swapAddonDir({
        liveDir: live,
        stagedDir: staged,
        asideDir: aside,
        journalDir: journals,
        rename,
      }),
    ).toThrow(AddonSwapRestoreFailedError)
    expect(fs.readdirSync(journals)).toHaveLength(1)
    // The next boot repairs it.
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('leaves the old copy alone when the first rename fails (a file open on Windows)', () => {
    const rename = (from: string, to: string): void => {
      if (from === live) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      fs.renameSync(from, to)
    }
    expect(() =>
      swapAddonDir({
        liveDir: live,
        stagedDir: staged,
        asideDir: aside,
        journalDir: journals,
        rename,
      }),
    ).toThrow('busy')
    expect(version(live)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('two swaps of one live folder never share a journal file', () => {
    const names: string[] = []
    const rename = (from: string, to: string): void => {
      if (from === live) names.push(...fs.readdirSync(journals))
      fs.renameSync(from, to)
    }
    swapAddonDir({
      liveDir: live,
      stagedDir: staged,
      asideDir: aside,
      journalDir: journals,
      rename,
    })
    tree(staged, '3')
    swapAddonDir({
      liveDir: live,
      stagedDir: staged,
      asideDir: path.join(root, 'addons', '.backups', 'y'),
      journalDir: journals,
      rename,
    })
    expect(new Set(names).size).toBe(2)
  })

  it('recovers a replace killed between the two renames: the old copy comes back', () => {
    killedJournal('replace')
    expect(fs.existsSync(live)).toBe(false)
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('1')
    expect(fs.existsSync(staged)).toBe(false)
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('recovers a rollback killed between the two renames: the backup is promoted, the bad copy stays aside', () => {
    // Rollback: staged is the good backup (v2), the live copy (v1) is the bad one.
    killedJournal('restore')
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('2')
    expect(version(aside)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('recovers two journals of one folder oldest first, whatever their file names', () => {
    // Older: a replace killed after the first rename (the old copy v1 sits aside).
    // Newer: a restore whose staged copy is v2. Oldest first leaves v1; the other order v2.
    const aside2 = path.join(root, 'addons', '.backups', 'y')
    tree(aside2, '2')
    fs.mkdirSync(journals, { recursive: true })
    fs.renameSync(live, aside)
    fs.writeFileSync(
      path.join(journals, 'zzz-older.json'),
      JSON.stringify({
        liveDir: live,
        stagedDir: staged,
        asideDir: aside,
        intent: 'replace',
        at: 1,
      }),
    )
    fs.writeFileSync(
      path.join(journals, 'aaa-newer.json'),
      JSON.stringify({
        liveDir: live,
        stagedDir: aside2,
        asideDir: aside,
        intent: 'restore',
        at: 2,
      }),
    )
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('1')
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('recovery of a finished rollback never deletes the backup it promoted', () => {
    swapAddonDir({
      liveDir: live,
      stagedDir: staged,
      asideDir: aside,
      journalDir: journals,
      intent: 'restore',
    })
    // A stale journal of that swap whose staged path still holds a copy.
    tree(staged, '9')
    fs.writeFileSync(
      path.join(journals, 'stale.json'),
      JSON.stringify({ liveDir: live, stagedDir: staged, asideDir: aside, intent: 'restore' }),
    )
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('2')
    expect(version(staged)).toBe('9')
  })

  it('recovery keeps a swap that completed and drops its journal', () => {
    swapAddonDir({ liveDir: live, stagedDir: staged, asideDir: aside, journalDir: journals })
    fs.writeFileSync(
      path.join(journals, 'stale.json'),
      JSON.stringify({ liveDir: live, stagedDir: staged, asideDir: aside, intent: 'replace' }),
    )
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('2')
    expect(fs.readdirSync(journals)).toEqual([])
  })
})
