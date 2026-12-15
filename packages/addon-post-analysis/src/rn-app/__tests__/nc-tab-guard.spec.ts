import { describe, expect, it } from 'vitest'
import { changeTab, draftGuard, type TabGuardRef } from '../nc-tab-guard.js'

describe('the Settings tab guard', () => {
  it('a dirty draft with the confirm declined leaves the tab unchanged', async () => {
    const guard: TabGuardRef = { current: draftGuard(() => true, async () => false) }
    let tab = 'alarm'
    expect(await changeTab(guard, () => (tab = 'targets'))).toBe(false)
    expect(tab).toBe('alarm')
  })
  it('a dirty draft with the confirm accepted switches', async () => {
    const guard: TabGuardRef = { current: draftGuard(() => true, async () => true) }
    let tab = 'alarm'
    await changeTab(guard, () => (tab = 'targets'))
    expect(tab).toBe('targets')
  })
  it('a clean draft switches without asking', async () => {
    let asked = false
    const guard: TabGuardRef = {
      current: draftGuard(() => false, async () => {
        asked = true
        return false
      }),
    }
    let tab = 'alarm'
    await changeTab(guard, () => (tab = 'targets'))
    expect([tab, asked]).toEqual(['targets', false])
  })
  it('a page with no guard registered does not block', async () => {
    let tab = 'alarm'
    await changeTab({ current: null }, () => (tab = 'targets'))
    expect(tab).toBe('targets')
  })
})
