/**
 * An Alexa Echo target is a stored record like any other (planning#946): a create with a session
 * is owned by that user, a create with none by the break-glass admin.
 */
import {
  type CapCaller,
  type IScopedLogger,
  makeInMemoryRecords,
  notificationTargetParts,
  type TargetOwnership,
  targetOwnerOf,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { alexaNotifyRecordKinds } from '../speak/echo-store.js'
import { alexaTargetKind } from '../speak/provider.js'

const USER: CapCaller = { userId: 'u1', isAdmin: false }

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

async function echoPart(breakGlassAdmin: string | null) {
  const memory = makeInMemoryRecords('import-alexa')
  await memory.records.declare(alexaNotifyRecordKinds)
  const ownership: TargetOwnership = { logger: quiet, breakGlassAdmin: async () => breakGlassAdmin }
  const [first] = notificationTargetParts(
    memory.records,
    {
      descriptors: [alexaTargetKind()],
      kinds: alexaNotifyRecordKinds,
      mintId: (() => {
        let n = 0
        return () => `minted-${++n}`
      })(),
      canProbe: () => false,
    },
    ownership,
  )
  if (first === undefined) throw new Error('no Echo instance kind')
  return first
}

describe('an Alexa Echo target is owned', () => {
  it('a sessionless create is owned by the break-glass admin, a user create by the user', async () => {
    const { provider, kind } = await echoPart('root')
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
})
