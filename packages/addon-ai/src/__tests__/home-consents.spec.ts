/** A person's word on sending what is read in their home, kept per destination and mark (planning#1665). */
import type { AiAssistDestinationMark } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { AutomaticMember } from '../assist/automatic.js'
import { HomeConsents } from '../assist/home-consents.js'

function online(id: string, usesYourData = false): AutomaticMember {
  return {
    ref: `ai:${id}`,
    reach: 'hub-cloud',
    candidate: {
      destinationId: id,
      provider: id,
      reach: 'hub-cloud',
      usesYourData,
      owner: 'house',
      resting: false,
      restingUntil: null,
    },
    languages: null,
  }
}
const HOME: AutomaticMember = {
  ref: 'ai:home',
  reach: 'hub-local',
  candidate: null,
  languages: null,
}
const mark = (destinationId: string, usesYourData = false): AiAssistDestinationMark => ({
  destinationId,
  usesYourData,
})
const A = online('a')
const B = online('b')

/** What a run of `who` that may use `members` is told, one after the other. */
function told(home: HomeConsents, members: readonly AutomaticMember[], who = 'ann'): string[] {
  const word = home.forRun(who, members)
  return members.map((member) => word(member).kind)
}

describe('the yes for what is read in the home', () => {
  it('stands for the destinations it was given for, and for that person', () => {
    const home = new HomeConsents()
    expect(told(home, [HOME, A, B])).toEqual(['allowed', 'ask', 'ask'])
    home.answer('ann', { destinations: [mark('a')], answer: 'allow' })
    expect(told(home, [HOME, A, B])).toEqual(['allowed', 'allowed', 'ask'])
    home.answer('ann', { destinations: [mark('b')], answer: 'allow' })
    expect(told(home, [A, B])).toEqual(['allowed', 'allowed'])
    expect(told(home, [A], 'bob')).toEqual(['ask'])
  })

  it('is asked again when the provider may use what it is sent since then', () => {
    const home = new HomeConsents()
    home.answer('ann', { destinations: [mark('a')], answer: 'allow' })
    const marked = online('a', true)
    const word = home.forRun('ann', [marked])(marked)
    expect(word).toMatchObject({
      kind: 'ask',
      failure: {
        for: 'home',
        destinations: [{ destinationId: 'a', usesYourData: true, isNew: true }],
      },
    })
    home.answer('ann', { destinations: [mark('a', true)], answer: 'allow' })
    expect(told(home, [marked])).toEqual(['allowed'])
  })

  it('a no is for one question, about the models of that question', () => {
    const home = new HomeConsents()
    home.answer('ann', { destinations: [mark('a'), mark('b')], answer: 'not-this-time' })
    expect(told(home, [A])).toEqual(['declined'])
    expect(told(home, [A, B])).toEqual(['ask', 'declined'])
    expect(told(home, [B])).toEqual(['ask'])
  })

  it('taken back for one, it still stands for the other', () => {
    const home = new HomeConsents()
    home.answer('ann', { destinations: [mark('a'), mark('b')], answer: 'allow' })
    home.answer('ann', { destinations: [mark('a')], answer: 'ask-again' })
    expect(told(home, [A, B])).toEqual(['ask', 'allowed'])
  })
})
