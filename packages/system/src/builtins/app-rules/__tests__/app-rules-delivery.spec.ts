/** `delivery` at the door (planning#1636): beside the name, never written by a read. */
import { describe, expect, it } from 'vitest'
import type { SaveSourceRuleInput } from '@dominevo/types'
import { ANNA, draft, kind, rule, world } from './door-world.js'

const STUDY = { ...draft, name: 'Mine' }

/** An addon that stores exactly what it is given: the door is what remembers. */
function keeping(stored = rule('r-1', 'anna', { delivery: { keepInFrontMin: 5 } })) {
  const saves: SaveSourceRuleInput[] = []
  let row = stored
  const made = world({
    rules: [stored],
    provider: {
      listRules: async () => ({ rules: [row] }),
      saveRule: async (save) => {
        saves.push(save)
        row = {
          ...row,
          name: save.name,
          config: save.config,
          rev: row.rev + 1,
          targets: {
            kind: 'ids',
            ids: save.config['minutes'] === 99 ? ['t-bob'] : [],
          },
          delivery: save.delivery,
        }
        return { status: 'saved', rule: row }
      },
    },
  })
  return { ...made, saves, stored: () => row }
}

describe('how a rule is delivered, at the door', () => {
  it('tells each kind what a rule of it does by default, whatever the addon says', async () => {
    const { door } = world({ kinds: [kind(), kind({ kindId: 'doorbell' })] })
    const { sources } = await door.listSources({ caller: ANNA })
    expect(sources[0]?.kinds.map((each) => each.defaultDelivery)).toEqual([
      { keepInFrontMin: 0 },
      { keepInFrontMin: 2 },
    ])
  })

  it('hands on what a new rule says, and nothing when it says nothing', async () => {
    const { door, saves } = keeping()
    await door.save({ ...STUDY, caller: ANNA, delivery: { keepInFrontMin: 1 } })
    await door.save({ ...STUDY, caller: ANNA })
    expect(saves[0]?.delivery).toEqual({ keepInFrontMin: 1 })
    expect(saves[1]).not.toHaveProperty('delivery')
  })

  it('keeps the stored one when an app that does not know it saves the rule', async () => {
    const { door, stored } = keeping()
    const answer = await door.save({ ...STUDY, id: 'r-1', caller: ANNA })
    expect(answer).toMatchObject({ status: 'saved', rule: { delivery: { keepInFrontMin: 5 } } })
    expect(stored().delivery).toEqual({ keepInFrontMin: 5 })
  })

  it('goes back to the default of the kind with an empty one', async () => {
    const { door, stored } = keeping()
    await door.save({ ...STUDY, id: 'r-1', caller: ANNA, delivery: {} })
    expect(stored().delivery).toEqual({})
  })

  it('puts the previous one back when a refused change is undone', async () => {
    const { door, stored } = keeping(rule('r-1', 'anna'))
    const answer = await door.save({
      ...STUDY,
      id: 'r-1',
      caller: ANNA,
      config: { minutes: 99 },
      delivery: { keepInFrontMin: 5 },
    })
    expect(answer.status).toBe('refused')
    expect(stored().delivery).toEqual({})
  })

  it('does not write a default into a rule that a person only reads', async () => {
    const { door } = world({ rules: [rule('r-1', 'anna')] })
    const { rules } = await door.list({ caller: ANNA })
    expect(rules[0]).not.toHaveProperty('delivery')
  })

  it('says it when the addon is too old to store it', async () => {
    const { door, lines } = world({ rules: [rule('r-1', 'anna')] })
    await door.save({ ...STUDY, id: 'r-1', caller: ANNA, delivery: { keepInFrontMin: 2 } })
    expect(lines('warn').join()).toContain('did not store how long the rule stays in front')
  })
})
