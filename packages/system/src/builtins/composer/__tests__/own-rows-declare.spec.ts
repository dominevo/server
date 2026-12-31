import type { DeclaredDevicesSpec } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { declareOwnRows } from '../own-rows-declare.js'

describe('planning#1763: the composer declares its own rows', () => {
  it('asks for four at a time', async () => {
    const asked: DeclaredDevicesSpec[] = []
    await declareOwnRows(
      {
        reconcile: async (spec) => {
          asked.push(spec)
          return { integrationId: 'int_blocks', devices: [], removed: [], owned: true }
        },
      },
      'int_blocks',
      [],
    )

    expect(asked.map((spec) => [spec.integrationId, spec.concurrency])).toEqual([['int_blocks', 4]])
  })
})
