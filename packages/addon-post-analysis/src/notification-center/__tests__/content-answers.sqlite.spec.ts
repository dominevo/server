/**
 * planning#1504: the answers ledger over the REAL SQLite records engine, not the in-memory one.
 * The first answer of a step stands, a hand-over that is due is found through the `due` index
 * and no longer once it is final, and what was written is read back by a second store (the hub
 * after a restart).
 */
import { createRecordsAccess } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../../../system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { AnswerLedgerStep } from '../content-answers.js'
import { NcContentAnswersStore } from '../content-answers-store.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'

const NOW = 1_798_100_000_000
const owner = {
  addonId: 'words',
  occurrenceKey: 'practice:1',
  userId: 'ann',
  raisedAt: NOW - 60_000,
}
const pending = (step: string, choice: string): AnswerLedgerStep => ({
  step,
  choice,
  at: NOW,
  savedAt: NOW,
  handed: 'pending',
  attempts: 0,
  nextAttemptAt: NOW,
})

async function rig() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'pipeline-analytics',
    transport: world.transportFor('pipeline-analytics'),
    secrets: null,
  })
  await records.declare(ncDurableRecordKinds)
  const store = () => new NcContentAnswersStore({ records, logger: makeSilentLogger() })
  return { store }
}

/** Add `step` unless the row already holds one for it: the first answer stands. */
const answer = (store: NcContentAnswersStore, step: AnswerLedgerStep) =>
  store.change(owner, (held) => {
    const standing = held.find((kept) => kept.step === step.step)
    return standing === undefined
      ? { steps: [...held, step], value: step.choice }
      : { steps: held, value: standing.choice }
  })

describe('the answers ledger on the SQLite records engine', () => {
  it('keeps the first answer of a step, across two stores over one file', async () => {
    const { store } = await rig()
    expect(await store().read(owner)).toBeNull()
    expect(await answer(store(), pending('w:haus', 'a'))).toBe('a')
    expect(await answer(store(), pending('w:haus', 'b'))).toBe('a')
    expect(await answer(store(), pending('w:baum', 'c'))).toBe('c')
    const row = await store().read(owner)
    expect(row?.steps.map((step) => [step.step, step.choice, step.savedAt])).toEqual([
      ['w:haus', 'a', NOW],
      ['w:baum', 'c', NOW],
    ])
    expect(row?.raisedAt).toBe(owner.raisedAt)
  })

  it('finds a due hand-over through the index, not before its time and not once it is final', async () => {
    const { store } = await rig()
    const ledger = store()
    await answer(ledger, pending('w:haus', 'a'))
    expect(await ledger.due(NOW - 1)).toEqual([])
    const due = await ledger.due(NOW)
    expect(due.map((row) => [row.addonId, row.occurrenceKey, row.userId])).toEqual([
      ['words', 'practice:1', 'ann'],
    ])
    await ledger.change(owner, (held) => ({
      steps: held.map((step) => ({ ...step, handed: 'accepted' as const })),
      value: undefined,
    }))
    expect(await ledger.due(NOW + 1)).toEqual([])
    expect((await store().read(owner))?.steps.map((step) => step.handed)).toEqual(['accepted'])
  })
})
