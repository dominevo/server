import { describe, expect, it } from 'vitest'
import { roleMenuActions, setupWindowAvailable } from '../setup/setup-policy'

describe('the setup window by product (planning#990)', () => {
  it('the viewer product never has one; the node product does', () => {
    expect(setupWindowAvailable('viewer')).toBe(false)
    expect(setupWindowAvailable('node')).toBe(true)
  })

  it('the viewer tray has no Change hub / setup entry', () => {
    expect(roleMenuActions('viewer', 'viewer')).toEqual(['reload-ui', 'open-logs'])
    expect(roleMenuActions('viewer', 'viewer')).not.toContain('setup')
  })

  it('the node tray is unchanged: restart the node, change the role', () => {
    expect(roleMenuActions('node', 'hub')).toEqual(['restart-node', 'setup'])
    expect(roleMenuActions('node', 'agent')).toEqual(['restart-node', 'setup'])
  })
})
