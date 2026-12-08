import { describe, expect, it } from 'vitest'
import { isClusterApplicableAddonUpdate } from '../cluster-update.cap.js'

const SYSTEM = '@dominevo/server'

describe('isClusterApplicableAddonUpdate', () => {
  it('applies an ordinary addon', () => {
    expect(isClusterApplicableAddonUpdate({ name: 'addon-x', category: 'addon' }, SYSTEM)).toBe(
      true,
    )
  })

  it('holds a core package', () => {
    expect(
      isClusterApplicableAddonUpdate({ name: 'addon-admin-ui', category: 'core' }, SYSTEM),
    ).toBe(false)
  })

  it('holds an entry with no category: only an explicit addon is applied', () => {
    expect(isClusterApplicableAddonUpdate({ name: 'addon-x' }, SYSTEM)).toBe(false)
  })

  it('holds the server package itself, compared by name', () => {
    expect(isClusterApplicableAddonUpdate({ name: SYSTEM, category: 'addon' }, SYSTEM)).toBe(false)
  })

  it('holds a blocked update, even with an empty blockedBy list', () => {
    expect(
      isClusterApplicableAddonUpdate({ name: 'a', category: 'addon', blockedBy: [] }, SYSTEM),
    ).toBe(false)
    expect(
      isClusterApplicableAddonUpdate({ name: 'a', category: 'addon', blockedBy: [{}] }, SYSTEM),
    ).toBe(false)
  })
})
