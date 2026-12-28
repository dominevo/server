import { describe, expect, it } from 'vitest'
import { reachInputsOf, viewThatHolds } from '../verdict-age'
import { localVerdict, providerOf, viewOf } from './fixtures'

const values = (model: string) => new Map([['ai:oak', { providerId: 'home', model }]])
const home = (baseUrl: string) => [providerOf('home', { providerConfig: { baseUrl } })]
const NEAR = 'http://192.0.2.20/v1'
const view = viewOf([localVerdict('oak')])
const then = reachInputsOf(values('oak-30'), home(NEAR))

describe('a verdict of the hub', () => {
  it('holds while the model and its provider are the same', () => {
    expect(viewThatHolds(view, then, reachInputsOf(values('oak-30'), home(NEAR)))).toBe(view)
  })

  it('says nothing of another model behind the same record, or at another address', () => {
    for (const now of [
      reachInputsOf(values('big:cloud'), home(NEAR)),
      reachInputsOf(values('oak-30'), home('https://llm.example.com/v1')),
    ]) {
      expect(viewThatHolds(view, then, now).verdict.profiles).toEqual([])
    }
  })

  it('holds where the providers were not read, on either side', () => {
    const unread = reachInputsOf(values('oak-30'), undefined)
    expect(viewThatHolds(view, unread, then)).toBe(view)
    expect(viewThatHolds(view, then, unread)).toBe(view)
  })
})
