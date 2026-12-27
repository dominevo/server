import { describe, expect, it } from 'vitest'
import { createAddonRosterReadiness } from '../addon-roster-readiness.js'

const nothing = async (): Promise<void> => undefined

describe('is the addon list of an agent complete (planning#1678)', () => {
  it('only when the load of the boot has finished, whatever a reload did before', async () => {
    const roster = createAddonRosterReadiness()
    expect(roster.complete()).toBe(false)
    await roster.reload(nothing)
    expect(roster.complete()).toBe(false)
    await roster.boot(async () => expect(roster.complete()).toBe(false))
    expect(roster.complete()).toBe(true)
  })

  it('not after a boot that failed', async () => {
    const roster = createAddonRosterReadiness()
    await expect(roster.boot(async () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(roster.complete()).toBe(false)
  })

  it('not from a delivery to the end of a reload that began after it', async () => {
    const roster = createAddonRosterReadiness()
    await roster.boot(nothing)
    // This pass had already read the directory when the addon was taken off.
    await roster.reload(async () => roster.evicted())
    expect(roster.complete()).toBe(false)
    await expect(roster.reload(async () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(roster.complete()).toBe(false)
    await roster.reload(nothing)
    expect(roster.complete()).toBe(true)
  })
})
