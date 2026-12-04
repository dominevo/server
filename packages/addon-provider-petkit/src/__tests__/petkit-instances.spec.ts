import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildPetkitInstances, petkitConnectionOf, petkitRecordKinds } from '../petkit-instances.js'

const PASSWORD = 'acct-pw-CANARY-91'
const INTEGRATION_ID = 'int_0001'
const RECORD = {
  name: 'Family account',
  email: 'marked@example.com',
  password: PASSWORD,
  region: 'us',
  timezone: 'Europe/Rome',
  pollIntervalMs: 45000,
}

async function world() {
  const mem = makeInMemoryRecords('provider-petkit')
  await mem.records.declare(petkitRecordKinds)
  await mem.records
    .kind(petkitRecordKinds.connections)
    .put({ id: INTEGRATION_ID, data: RECORD }, { ifRev: 0 })
  return { mem }
}

describe('petkit integration instances', () => {
  it('the record holds every field and the password, kept out of the stored body', async () => {
    const w = await world()
    const handle = w.mem.records.kind(petkitRecordKinds.connections)
    expect((await handle.getResolved(INTEGRATION_ID))?.data).toEqual(RECORD)
    expect(JSON.stringify([...(w.mem.tables.get('connections')?.values() ?? [])])).not.toContain(
      PASSWORD,
    )
  })

  it('the runtime reads the connection from the record, password included', async () => {
    const w = await world()
    const instances = buildPetkitInstances(w.mem.records, {
      onChanged: async () => undefined,
      tester: {
        testSettings: async () => ({ outcome: 'validated' }),
      },
    })
    expect(await petkitConnectionOf(instances, INTEGRATION_ID)).toEqual({
      email: 'marked@example.com',
      password: PASSWORD,
      region: 'us',
      timezone: 'Europe/Rome',
      pollIntervalMs: 45000,
    })
    expect(await petkitConnectionOf(instances, 'int_9999')).toBeNull()
  })

  it('the test hook answers for a draft: the probe verdict, tri-state', async () => {
    const w = await world()
    const seen: Record<string, unknown>[] = []
    const build = (outcome: { outcome: 'validated' } | { outcome: 'rejected'; error: string }) =>
      buildPetkitInstances(w.mem.records, {
        onChanged: async () => undefined,
        tester: {
          testSettings: async ({ settings }) => {
            seen.push(settings)
            return outcome
          },
        },
      })
    const ok = await build({ outcome: 'validated' }).testInstance?.({
      id: null,
      values: { email: 'a@example.com', password: 'typed-pw' },
    })
    expect(ok).toMatchObject({ success: true, status: 'validated' })
    expect(seen[0]).toMatchObject({ password: 'typed-pw' })
    const bad = await build({
      outcome: 'rejected',
      error: 'nope',
    }).testInstance?.({
      id: null,
      values: { email: 'a@example.com', password: 'x' },
    })
    expect(bad).toMatchObject({
      success: false,
      status: 'rejected',
      error: 'nope',
    })
  })
})
