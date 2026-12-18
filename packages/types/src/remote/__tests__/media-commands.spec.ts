import { describe, expect, it } from 'vitest'
import { decidePowerStyle } from '../media-commands.js'
import { deriveDefaultLayout } from '../remote-default-layout.js'
import { RemoteLayoutPayloadSchema } from '../remote-config.js'

const resolves = (...roles: string[]) => {
  const set = new Set(roles)
  return (role: string) => set.has(role)
}

describe('decidePowerStyle', () => {
  const all = { power: true, on: true, off: true }
  const toggleOnly = { power: true, on: false, off: false }
  const pairOnly = { power: false, on: true, off: true }
  const halfPair = { power: false, on: true, off: false }

  it('auto prefers the discrete pair, then the toggle, else none', () => {
    expect(decidePowerStyle('auto', all)).toBe('discrete')
    expect(decidePowerStyle('auto', pairOnly)).toBe('discrete')
    expect(decidePowerStyle('auto', toggleOnly)).toBe('toggle')
    expect(decidePowerStyle('auto', halfPair)).toBe('none')
    expect(decidePowerStyle('auto', { power: false, on: false, off: false })).toBe('none')
  })

  it('a pair with one half only is not discrete: the toggle serves, if there is one', () => {
    expect(decidePowerStyle('auto', { power: true, on: true, off: false })).toBe('toggle')
  })

  it('a forced style the roles cannot serve is none, never the other style', () => {
    expect(decidePowerStyle('toggle', all)).toBe('toggle')
    expect(decidePowerStyle('toggle', pairOnly)).toBe('none')
    expect(decidePowerStyle('discrete', all)).toBe('discrete')
    expect(decidePowerStyle('discrete', toggleOnly)).toBe('none')
  })
})

describe('deriveDefaultLayout', () => {
  it('is null when nothing resolves', () => {
    expect(deriveDefaultLayout(resolves(), [])).toBeNull()
  })

  it('places only the controls whose roles resolve, and the result is a valid layout', () => {
    const layout = deriveDefaultLayout(resolves('power', 'volume_up', 'volume_down', 'mute'), [])
    expect(layout).not.toBeNull()
    if (layout === null) return
    expect(RemoteLayoutPayloadSchema.safeParse(layout).success).toBe(true)
    const roles = layout.buttons.map((button) => button.role)
    expect(roles).toContain('power')
    expect(roles).toContain('volume_up')
    expect(roles).not.toContain('up')
    expect(roles).not.toContain('digit_1')
  })

  it('gives a resolving custom button a place of its own', () => {
    const layout = deriveDefaultLayout(resolves('custom:netflix'), [
      { role: 'custom:netflix', label: 'Netflix' },
    ])
    expect(layout?.buttons.map((button) => button.role)).toEqual(['custom:netflix'])
  })

  it('is stable: the same roles give the same layout', () => {
    const roles = ['power', 'up', 'down', 'left', 'right', 'ok', 'volume_up', 'volume_down']
    expect(deriveDefaultLayout(resolves(...roles), [])).toEqual(
      deriveDefaultLayout(resolves(...roles), []),
    )
  })
})
