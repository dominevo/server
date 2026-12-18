import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { PushHubId, personalDevicePushHubRecordKinds } from '../push/push-hub-id.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function records() {
  const memory = makeInMemoryRecords('provider-personal-devices')
  await memory.records.declare(personalDevicePushHubRecordKinds)
  return memory.records
}

describe('PushHubId', () => {
  it('makes a random UUID once and answers the same one to every reader, across instances', async () => {
    const shared = await records()
    const first = PushHubId.of(shared)
    const [a, b] = await Promise.all([first.get(), first.get()])
    expect(a).toMatch(UUID)
    expect(b).toBe(a)
    expect(await PushHubId.of(shared).get()).toBe(a)
  })

  it('differs between hubs', async () => {
    expect(await PushHubId.of(await records()).get()).not.toBe(
      await PushHubId.of(await records()).get(),
    )
  })
})
