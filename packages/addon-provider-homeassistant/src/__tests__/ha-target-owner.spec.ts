/**
 * A Home Assistant notify target is a stored record like any other (planning#946): a create with a
 * session is owned by that user, a create with none by the break-glass admin, through the same
 * door as every `notify-*` provider.
 */
import {
  type CapCaller,
  composeInstanceKinds,
  type IScopedLogger,
  makeInMemoryRecords,
  notificationTargetParts,
  type TargetOwnership,
  targetOwnerOf,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { haNotifyRecordKinds, homeassistantTargetKind } from '../ha-notification-output.js'

const USER: CapCaller = { userId: 'u1', isAdmin: false }

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

async function haPart(breakGlassAdmin: string | null) {
  const memory = makeInMemoryRecords('provider-homeassistant')
  await memory.records.declare(haNotifyRecordKinds)
  const ownership: TargetOwnership = { logger: quiet, breakGlassAdmin: async () => breakGlassAdmin }
  const [first] = notificationTargetParts(
    memory.records,
    {
      descriptors: [homeassistantTargetKind('provider-homeassistant')],
      kinds: haNotifyRecordKinds,
      mintId: (() => {
        let n = 0
        return () => `minted-${++n}`
      })(),
      canProbe: () => false,
    },
    ownership,
  )
  if (first === undefined) throw new Error('no HA instance kind')
  return first
}

describe('a Home Assistant target is owned', () => {
  it('a sessionless create is owned by the break-glass admin, a user create by the user', async () => {
    const { provider, kind } = await haPart('root')
    const sessionless = await provider.createInstance({ name: 'A', kind: kind.id, values: {} })
    const byUser = await provider.createInstance({
      name: 'B',
      kind: kind.id,
      values: {},
      caller: USER,
    })
    const owner = async (id: string): Promise<string | null> => {
      const row = await provider.getInstance({ id })
      return row === null ? null : targetOwnerOf(row)
    }
    expect(await owner(sessionless.id)).toBe('root')
    expect(await owner(byUser.id)).toBe('u1')
  })

  it('a user on the composed door sees and creates only their own (the caller reaches the part)', async () => {
    const part = await haPart('root')
    const composed = composeInstanceKinds([part], {
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'account',
      canTest: false,
    })
    const kind = part.kind.id
    const mine = await composed.createInstance({ name: 'Mine', kind, values: {}, caller: USER })
    const theirs = await composed.createInstance({
      name: 'Theirs',
      kind,
      values: {},
      caller: { userId: 'u2', isAdmin: false },
    })
    expect((await composed.listInstances({ caller: USER })).map((row) => row.id)).toEqual([mine.id])
    expect((await composed.listInstances({})).map((row) => row.id).sort()).toEqual(
      [mine.id, theirs.id].sort(),
    )
  })
})
