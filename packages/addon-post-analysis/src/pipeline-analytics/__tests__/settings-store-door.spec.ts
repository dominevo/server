/** The specs over real SQLite prove what the hub accepts only while their client IS the door. */
import { SqliteSettingsBackend } from '@dominevo/server/system'
import { expect, it } from 'vitest'
import { clientThroughDoor } from './support/settings-store-door.js'

it('the client of the real-SQLite specs refuses what the hub refuses', async () => {
  const backend = new SqliteSettingsBackend(':memory:')
  await backend.initialize()
  try {
    const store = clientThroughDoor(backend)
    await expect(store.count.query({ collection: '_migrations' })).rejects.toThrow(/reserved/i)
    await expect(
      store.query.query({ collection: 'x', filter: { limit: 'all' as never } }),
    ).rejects.toMatchObject({ code: 'invalid-input' })
  } finally {
    await backend.shutdown()
  }
})
