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
  return members.map((member) => word(member, members).kind)
}

describe('the yes for what is read in the home', () => {
  it('stands for the destinations it was given for, and for that person', () => {
    const home = new HomeConsents()
    expect(told(home, [HOME, A, B])).toEqual(['allowed', 'ask', 'ask'])
    home.allow('ann', [mark('a')])
    expect(told(home, [HOME, A, B])).toEqual(['allowed', 'allowed', 'ask'])
    home.allow('ann', [mark('b')])
    expect(told(home, [A, B])).toEqual(['allowed', 'allowed'])
    expect(told(home, [A], 'bob')).toEqual(['ask'])
  })

  it('is asked again when the provider may use what it is sent since then', () => {
    const home = new HomeConsents()
    home.allow('ann', [mark('a')])
    const marked = online('a', true)
    const word = home.forRun('ann', [marked])(marked, [marked])
    expect(word).toMatchObject({
      kind: 'ask',
      failure: {
        for: 'home',
        destinations: [{ destinationId: 'a', usesYourData: true, isNew: true }],
      },
    })
    home.allow('ann', [mark('a', true)])
    expect(told(home, [marked])).toEqual(['allowed'])
  })

  it('a no is for one question, about the models of that question', () => {
    const home = new HomeConsents()
    home.notThisTime('ann', [mark('a'), mark('b')])
    expect(told(home, [A])).toEqual(['declined'])
    expect(told(home, [A, B])).toEqual(['ask', 'declined'])
    expect(told(home, [B])).toEqual(['ask'])
  })

  it('asks about the models the run may use at that moment', () => {
    const home = new HomeConsents()
    home.allow('ann', [mark('a')])
    const word = home.forRun('ann', [A])
    expect(word(B, [B])).toMatchObject({
      kind: 'ask',
      failure: { destinations: [{ destinationId: 'b', isNew: true }] },
    })
  })

  it('a no for a model the run comes to later is used up too, one said meanwhile is not', () => {
    const home = new HomeConsents()
    home.notThisTime('ann', [mark('b')])
    const word = home.forRun('ann', [A])
    expect(word(B, [B]).kind).toBe('declined')
    expect(told(home, [B])).toEqual(['ask'])
    home.notThisTime('ann', [mark('b')])
    const again = home.forRun('ann', [A])
    home.notThisTime('ann', [mark('b')])
    expect(again(B, [B]).kind).toBe('declined')
    expect(told(home, [B])).toEqual(['declined'])
  })

  it('taken back, none of the person stands, and those of others do', () => {
    const home = new HomeConsents()
    for (const who of ['ann', 'bob']) {
      home.allow(who, [mark('a'), mark('b')])
    }
    home.takeBackAll('ann')
    expect(told(home, [A, B])).toEqual(['ask', 'ask'])
    expect(told(home, [A, B], 'bob')).toEqual(['allowed', 'allowed'])
  })
})
