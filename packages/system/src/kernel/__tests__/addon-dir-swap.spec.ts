import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recoverInterruptedSwaps, swapAddonDir } from '../addon-dir-swap.js'
import { AddonSwapGate } from '../addon-swap-gate.js'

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

  it('puts the new copy in place, keeps the old aside, holds the gate across it', () => {
    const gate = new AddonSwapGate()
    const seen: boolean[] = []
    gate.onChange(() => seen.push(gate.isSwapping(live)))
    swapAddonDir({ liveDir: live, stagedDir: staged, asideDir: aside, journalDir: journals, gate })
    expect(version(live)).toBe('2')
    expect(version(aside)).toBe('1')
    expect(seen).toEqual([true, false])
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('puts the old copy back when the second rename fails, and releases the gate', () => {
    const gate = new AddonSwapGate()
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
        gate,
        rename,
      }),
    ).toThrow('boom')
    expect(version(live)).toBe('1')
    expect(gate.isSwapping(live)).toBe(false)
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('leaves the old copy alone when the first rename fails (a file open on Windows)', () => {
    const gate = new AddonSwapGate()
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
        gate,
        rename,
      }),
    ).toThrow('busy')
    expect(version(live)).toBe('1')
    expect(gate.isSwapping(live)).toBe(false)
  })

  it('recovers a process killed between the two renames: the old copy comes back', () => {
    // The kill: the first rename landed, the second never ran, nothing restored.
    fs.mkdirSync(journals, { recursive: true })
    fs.writeFileSync(
      path.join(journals, 'killed.json'),
      JSON.stringify({ liveDir: live, stagedDir: staged, asideDir: aside }),
    )
    fs.mkdirSync(path.dirname(aside), { recursive: true })
    fs.renameSync(live, aside)
    expect(fs.existsSync(live)).toBe(false)
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('1')
    expect(fs.existsSync(staged)).toBe(false)
    expect(fs.readdirSync(journals)).toEqual([])
  })

  it('recovery keeps a swap that completed and drops its journal', () => {
    swapAddonDir({
      liveDir: live,
      stagedDir: staged,
      asideDir: aside,
      journalDir: journals,
      gate: new AddonSwapGate(),
    })
    fs.writeFileSync(
      path.join(journals, 'stale.json'),
      JSON.stringify({ liveDir: live, stagedDir: staged, asideDir: aside }),
    )
    recoverInterruptedSwaps(journals, logger)
    expect(version(live)).toBe('2')
    expect(fs.readdirSync(journals)).toEqual([])
  })
})
