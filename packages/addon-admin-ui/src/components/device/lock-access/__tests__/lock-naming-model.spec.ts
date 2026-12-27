/** Naming a lock's users (planning#1683): which name wins, and what may be called "never seen". */
import { type LockOperation, LockUserAssignmentSchema, type LockUserNaming } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  activityTime,
  assignmentOf,
  latestUserIndex,
  type NamesRead,
  PERSON_NAME_MAX,
  personLabel,
  unnamedCount,
  userActivity,
} from '../lock-naming-model'

const given = (userIndex: number, name: string | null): LockUserNaming => ({
  userIndex,
  assignment: { kind: 'account', accountId: 'acc-1' },
  name,
})
const ready = (...names: LockUserNaming[]): NamesRead => ({ status: 'ready', names })
const opened = (userRef: string, at: number): LockOperation => ({
  operation: 'unlock',
  at,
  principal: { kind: 'lock-user', userRef, name: null, method: 'rfid', source: 'lock' },
})

describe('personLabel', () => {
  it('Dominevo name, else the lock name, else the slot', () => {
    const user = { userIndex: 3, name: 'Lock' }
    expect(personLabel(user, ready(given(3, 'Anna')))).toEqual({ kind: 'named', name: 'Anna' })
    expect(personLabel(user, ready())).toEqual({ kind: 'named', name: 'Lock' })
    expect(personLabel({ userIndex: 3, name: null }, ready(given(3, null)))).toEqual({
      kind: 'slot',
      userIndex: 3,
    })
  })

  it('nobody is counted as unnamed while the names are not known', () => {
    const users = [
      { userIndex: 1, name: null },
      { userIndex: 2, name: null },
    ]
    expect(unnamedCount(users, ready(given(1, 'Anna')))).toBe(1)
    expect(unnamedCount(users, { status: 'pending' })).toBe(0)
    expect(unnamedCount(users, { status: 'error' })).toBe(0)
  })
})

describe('userActivity', () => {
  const stored = [{ name: null, userRef: '1', method: 'pin' as const, lastAt: 100 }]

  it('"never" needs a history that answered and was read to its end', () => {
    expect(
      userActivity(2, { status: 'ready', principals: stored, complete: true }, null).kind,
    ).toBe('never')
    expect(
      userActivity(2, { status: 'ready', principals: stored, complete: false }, null).kind,
    ).toBe('unknown')
    expect(userActivity(2, { status: 'error' }, null).kind).toBe('unknown')
    expect(userActivity(2, { status: 'pending' }, null).kind).toBe('pending')
  })

  it('the operation on the slice shows before the history has stored it', () => {
    const read = { status: 'ready', principals: stored, complete: true } as const
    expect(userActivity(1, read, opened('1', 200))).toEqual({
      kind: 'seen',
      at: 200,
      method: 'rfid',
    })
    expect(userActivity(1, read, opened('1', 50))).toEqual({ kind: 'seen', at: 100, method: 'pin' })
    expect(userActivity(2, { status: 'error' }, opened('2', 200)).kind).toBe('seen')
    expect(latestUserIndex([{ userIndex: 1 }, { userIndex: 2 }], read, opened('2', 200))).toBe(2)
  })
})

describe('what the dialog saves', () => {
  it('a name is trimmed, never empty, and no longer than the cap takes', () => {
    expect(assignmentOf({ kind: 'name', text: ' Anna ' })).toEqual({ kind: 'name', name: 'Anna' })
    expect(assignmentOf({ kind: 'name', text: '  ' })).toBeNull()
    expect(assignmentOf({ kind: 'none' })).toBeNull()
    const longest = { kind: 'name', name: 'a'.repeat(PERSON_NAME_MAX) }
    expect(LockUserAssignmentSchema.safeParse(longest).success).toBe(true)
    expect(
      LockUserAssignmentSchema.safeParse({ ...longest, name: `${longest.name}a` }).success,
    ).toBe(false)
  })

  it('the time is the clock today, with the day before that', () => {
    const now = new Date(2026, 4, 10, 20, 0).getTime()
    expect(activityTime(new Date(2026, 4, 10, 19, 19).getTime(), now, 'it')).toBe('19:19')
    expect(activityTime(new Date(2026, 4, 9, 19, 19).getTime(), now, 'it')).toMatch(/9.*19:19/)
  })
})
