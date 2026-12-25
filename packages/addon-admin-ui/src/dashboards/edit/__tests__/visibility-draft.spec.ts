import type { AutomationWhen } from '@dominevo/types'
import type { DashboardWidgetVisibility } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import {
  isUnfinished,
  showsToNobody,
  visibilityDraftOf,
  withScreen,
  withVisibility,
} from '../visibility-draft'

const WHEN: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }
const NEWER = { weather: 'rain' }
const FREE = visibilityDraftOf(undefined)

it('stores nothing for a rule that limits nothing', () => {
  expect(withVisibility(undefined, FREE)).toBeUndefined()
  const nobodyLeftOut = { ...FREE, audience: 'except', userIds: [] } as const
  expect(withVisibility(undefined, nobodyLeftOut)).toBeUndefined()
  expect(
    withVisibility(undefined, { ...FREE, when: { kind: 'all', children: [] } }),
  ).toBeUndefined()
  // Chosen, then everybody again.
  expect(withVisibility(undefined, { ...FREE, userIds: ['bob'] })).toBeUndefined()
})

it('gives back what was stored, and keeps what it does not know', () => {
  const stored: DashboardWidgetVisibility = {
    ...NEWER,
    screens: ['phone'],
    people: { mode: 'only', userIds: ['bob'], ...NEWER },
    when: WHEN,
  }
  expect(withVisibility(stored, visibilityDraftOf(stored))).toEqual(stored)
  expect(withVisibility(stored, FREE)).toEqual(NEWER)
})

it('stores the screens in one order', () => {
  const phone = withScreen(withScreen(FREE, 'phone', false), 'desktop', false)
  expect(phone.screens).toEqual(['tablet'])
  expect(withScreen(phone, 'phone', true).screens).toEqual(['phone', 'tablet'])
})

it('says what is to be finished', () => {
  expect(showsToNobody({ ...FREE, audience: 'only' })).toBe(true)
  expect(showsToNobody({ ...FREE, audience: 'only', userIds: ['bob'] })).toBe(false)
  const held: AutomationWhen = {
    kind: 'device-is',
    deviceId: 1,
    cap: 'switch',
    fieldPath: 'on',
    operator: 'eq',
    value: true,
    for: { mode: 'held', ms: 1000 },
  }
  expect(isUnfinished({ ...FREE, when: held })).toBe(true)
  expect(isUnfinished({ ...FREE, when: WHEN })).toBe(false)
})
