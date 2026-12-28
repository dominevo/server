import { describe, expect, it } from 'vitest'
import { dailyUnitsOf, policyWrite } from '../policy-write'
import { localVerdict, onlineVerdict, viewOf } from './fixtures'

describe('what a save of the policy writes', () => {
  it('sends back what the page does not edit', () => {
    const view = viewOf([localVerdict('oak')], {
      automatic: { chat: ['ai:oak'], talk: ['ai:echo'] },
      features: { 'ai:oak': ['home-questions', 'pages'] },
    })
    expect(policyWrite(view, { dailyTokensPerPerson: 50_000 })).toEqual({
      ...view.policy,
      revision: 'r1',
      dailyTokensPerPerson: 50_000,
      onlineDestinations: {},
    })
  })

  it('names the read a list was edited on, not a later one', () => {
    const write = policyWrite({ ...viewOf([]), revision: 'r2' }, { chat: [], revision: 'r1' })
    expect(write.revision).toBe('r1')
  })

  it('keeps the words it does not know when it changes the home permissions', () => {
    const view = viewOf([], { features: { 'ai:oak': ['pages', 'home-questions', 'home-changes'] } })
    expect(policyWrite(view, { home: { 'ai:oak': ['home-questions'] } }).features).toEqual({
      'ai:oak': ['pages', 'home-questions'],
    })
  })

  it('names the destination of an online model only when it was drawn, allowed before or not', () => {
    const sky = onlineVerdict('sky')
    const sea = onlineVerdict('sea', { onlinePermitted: true, blockedBy: null })
    const view = viewOf([sky, sea], { automatic: { chat: ['ai:sky', 'ai:sea'] } })
    expect(policyWrite(view, {}).onlineDestinations).toEqual({})
    expect(policyWrite(view, { shown: ['ai:sky'] }).onlineDestinations).toEqual({
      'ai:sky': sky.destination,
    })
  })

  it('never names a destination of a model that is in no list', () => {
    const view = viewOf([onlineVerdict('sky')])
    expect(policyWrite(view, { shown: ['ai:sky'] }).onlineDestinations).toEqual({})
  })

  it('leaves out a model that is gone, which the hub would refuse the save for', () => {
    const view = viewOf(
      [localVerdict('oak'), localVerdict('old', { reach: null, blockedBy: 'profile-missing' })],
      { automatic: { chat: ['ai:old', 'ai:oak'] } },
    )
    expect(policyWrite(view, {}).automatic).toEqual({ chat: ['ai:oak'] })
  })

  it('a model that was never allowed stays in the list, and a save about something else allows nothing', () => {
    const view = viewOf([onlineVerdict('sky')], { automatic: { chat: ['ai:sky'] } })
    const write = policyWrite(view, { dailyTokensPerPerson: 2000 })
    expect(write.automatic).toEqual({ chat: ['ai:sky'] })
    expect(write.onlineDestinations).toEqual({})
  })
})

describe('a typed daily limit', () => {
  it.each([
    ['50000', 50_000],
    [' 1000 ', 1000],
    ['999', null],
    ['', null],
    ['1e6', null],
    ['12.5', null],
  ])('%s', (typed, value) => expect(dailyUnitsOf(typed)).toBe(value))
})
