import {
  AutomationRecipeSchema,
  codeFingerprint,
  generateAutomationBlock,
  readRecipeLiteral,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CoreBlockStore } from '../core-block-store.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { coreBlockRecordsHarness, recordingLogger } from './fixtures.js'

const recipe = AutomationRecipeSchema.parse({
  when: {
    kind: 'device-becomes',
    deviceId: 5,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  },
  actions: [
    { kind: 'command', target: { kind: 'devices', ids: [6] }, actionId: 'switch.on', args: {} },
  ],
})
const CODE = generateAutomationBlock({ name: 'Lamp', recipe })

describe('core block generatedHash', () => {
  it('is stored when the saved code is what the generator writes, and cleared by a hand edit', async () => {
    const { store } = await coreBlockRecordsHarness(recordingLogger().logger, { newId: () => 'b1' })
    await store.load()
    const made = await store.create({ name: 'Lamp', code: CODE, enabled: true }, 'u')
    expect(made.generatedHash).toBe(codeFingerprint(CODE))
    const same = await store.update('b1', { enabled: false })
    expect(same.generatedHash).toBe(codeFingerprint(CODE))
    const edited = await store.update('b1', { code: `${CODE}\n// by hand` })
    expect(edited.generatedHash).toBeUndefined()
    const plain = await store.create(
      { name: 'Plain', code: 'export default () => {}', enabled: true },
      'u',
    )
    expect(plain.generatedHash).toBeUndefined()
  })

  it('is backfilled at load for a record whose code equals today generation, and only for it', async () => {
    const log = recordingLogger()
    let n = 0
    const { store, records } = await coreBlockRecordsHarness(log.logger, {
      newId: () => `b${(n += 1)}`,
    })
    await store.load()
    await store.create({ name: 'Lamp', code: CODE, enabled: true }, 'u')
    await store.create({ name: 'Old', code: CODE.replace('Lamp', 'Older'), enabled: true }, 'u')
    // Rows as an older version wrote them: no fingerprint.
    const kind = records.kind(coreBlocksRecordKinds.blocks)
    for (const row of (await kind.query({ limit: 10 })).records) {
      const { generatedHash: _drop, ...block } = row.data.block
      await kind.put({ id: row.id, data: { ...row.data, block } })
    }
    const reloaded = new CoreBlockStore({ blocks: kind, logger: log.logger })
    await reloaded.load()
    const byName = new Map(reloaded.list().map((b) => [b.name, b]))
    expect(byName.get('Lamp')?.generatedHash).toBe(codeFingerprint(CODE))
    expect(readRecipeLiteral(CODE).status).toBe('recipe')
    // `Old` was saved under another name: its code is not what today's generator writes for "Old".
    expect(byName.get('Old')?.generatedHash).toBeUndefined()
  })

  it('does not undo a save made while it is written', async () => {
    const log = recordingLogger()
    const { store, records } = await coreBlockRecordsHarness(log.logger, { newId: () => 'b1' })
    await store.load()
    await store.create({ name: 'Lamp', code: CODE, enabled: true }, 'u')
    const kind = records.kind(coreBlocksRecordKinds.blocks)
    const row = await kind.get('b1')
    if (row === null) throw new Error('setup: no row')
    const { generatedHash: _drop, ...block } = row.data.block
    await kind.put({ id: 'b1', data: { ...row.data, block } })

    const put = kind.put.bind(kind)
    let letGo = (): void => {}
    const gate = new Promise<void>((resolve) => {
      letGo = resolve
    })
    const puts = vi.spyOn(kind, 'put').mockImplementation(async (record) => {
      await gate
      return put(record)
    })
    const reloaded = new CoreBlockStore({ blocks: kind, logger: log.logger })
    const load = reloaded.load()
    await vi.waitFor(() => expect(puts).toHaveBeenCalled(), { interval: 1 })
    const save = reloaded.update('b1', { enabled: false })
    letGo()
    await Promise.all([load, save])
    const both = { enabled: false, generatedHash: codeFingerprint(CODE) }
    expect(reloaded.get('b1')).toMatchObject(both)
    expect((await kind.get('b1'))?.data.block).toMatchObject(both)
  })
})
