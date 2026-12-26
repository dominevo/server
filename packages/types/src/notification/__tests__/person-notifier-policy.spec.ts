import { describe, expect, it } from 'vitest'
import {
  personKeysOfKind,
  personKeysOfNotifier,
  personMayCreateNotifier,
  type PersonNotifierPolicy,
} from '../person-notifier-policy.js'

const VENDOR: PersonNotifierPolicy = { create: true, account: ['topic'], preferences: ['tags'] }

describe('what a person may do with a notifier', () => {
  it('a kind that says nothing, or not that a person may add it, is an administrator’s', () => {
    expect(personMayCreateNotifier(undefined)).toBe(false)
    expect(personMayCreateNotifier({})).toBe(false)
    expect(personMayCreateNotifier(VENDOR)).toBe(true)
    expect([...personKeysOfKind(undefined)]).toEqual([])
    // An account listed on a kind a person may not add is not theirs either.
    expect([...personKeysOfKind({ account: ['topic'], preferences: ['tags'] })]).toEqual(['tags'])
  })

  it('a notifier that holds what a person could not have set keeps its preferences only', () => {
    expect([...personKeysOfNotifier(VENDOR, ['topic', 'tags'])]).toEqual(['topic', 'tags'])
    expect([...personKeysOfNotifier(VENDOR, ['topic', 'serverUrl'])]).toEqual(['tags'])
    expect([...personKeysOfNotifier(undefined, [])]).toEqual([])
  })
})
