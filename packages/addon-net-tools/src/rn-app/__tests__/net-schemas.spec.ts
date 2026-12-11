import { describe, expect, it } from 'vitest'
import {
  HostKeyCheckSchema,
  HostListSchema,
  ListResultSchema,
  MeSchema,
  RemoveIdentityResultSchema,
  TrustResultSchema,
} from '../net-schemas.js'
import { hostFixture } from './net-fixtures.js'

describe('answers are parsed on arrival', () => {
  it('rejects a host list whose row lost a required field', () => {
    const { id: _id, ...broken } = hostFixture()
    expect(HostListSchema.safeParse([broken]).success).toBe(false)
  })
  it('keeps a terminal setting a newer hub adds, so an edit sends it back', () => {
    const [host] = HostListSchema.parse([hostFixture()])
    expect(host?.terminal).toMatchObject({ futureTerminalSetting: 'kept' })
  })
  it('rejects a host-key check with a state it does not know', () => {
    expect(HostKeyCheckSchema.safeParse({ state: 'weird' }).success).toBe(false)
    expect(HostKeyCheckSchema.safeParse({ state: 'unknown' }).success).toBe(false)
  })
  it('tells a listing from a refusal and requires the refusal to name a reason', () => {
    expect(
      ListResultSchema.parse({ kind: 'refused', reason: 'unreachable', detail: 'x' }).kind,
    ).toBe('refused')
    expect(ListResultSchema.safeParse({ kind: 'refused' }).success).toBe(false)
    expect(
      ListResultSchema.safeParse({
        kind: 'listed',
        path: '',
        entries: [{ name: 'a', kind: 'file', size: 'big', modifiedAt: null }],
      }).success,
    ).toBe(false)
  })
  it('a size that failed to measure stays null, never 0', () => {
    const listed = ListResultSchema.parse({
      kind: 'listed',
      path: '',
      entries: [{ name: 'a', kind: 'file', size: null, modifiedAt: null }],
    })
    expect(listed.kind === 'listed' && listed.entries[0]?.size).toBeNull()
  })
  it('names who uses a sign-in that cannot be removed', () => {
    expect(RemoveIdentityResultSchema.parse({ kind: 'in-use', hostIds: ['h1'] })).toEqual({
      kind: 'in-use',
      hostIds: ['h1'],
    })
    expect(RemoveIdentityResultSchema.safeParse({ kind: 'in-use' }).success).toBe(false)
  })
  it('a refused trust names its cause', () => {
    expect(TrustResultSchema.safeParse({ kind: 'refused', reason: 'nope' }).success).toBe(false)
  })
  it('the session role comes from the hub answer', () => {
    expect(MeSchema.parse({ id: 'u', username: 'x', isAdmin: true }).isAdmin).toBe(true)
    expect(MeSchema.parse({ id: 'u', username: 'x' }).isAdmin).toBeUndefined()
  })
})
