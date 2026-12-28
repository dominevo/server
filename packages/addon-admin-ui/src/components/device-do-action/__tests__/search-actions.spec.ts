import { describe, expect, it } from 'vitest'
import { deviceActions, searchActions } from '../action-picker-model'

describe('searchActions', () => {
  const actions = deviceActions({ id: 1, caps: ['switch', 'lock-control'] })
  const found = (query: string) =>
    searchActions(actions, 'en', (cap) => (cap === 'switch' ? 'Power outlet' : 'Door'), query).map(
      (action) => action.id,
    )

  it('finds a command by its label with a mistake, by its cap and by its id', () => {
    const [first] = actions
    expect(first).toBeDefined()
    expect(found('')).toEqual(actions.map((action) => action.id))
    expect(found('outelt')).toEqual(
      actions.filter((action) => action.cap === 'switch').map((action) => action.id),
    )
    expect(found(first?.id ?? '')).toContain(first?.id)
    expect(found('nothing like this')).toEqual([])
  })
})
