import { describe, expect, it } from 'vitest'
import type { EditProblem, ReadyEdit } from '../edit-store.js'
import {
  conflictChoices,
  editProblemWords,
  lostAccessKey,
  savedWhen,
  saveLineKey,
  whenKey,
} from '../edit-words.js'
import { EN } from '../i18n/index.js'

const ready = (over: Partial<ReadyEdit> = {}): ReadyEdit => ({
  phase: 'ready',
  target: { path: 'a.txt', name: 'a.txt' },
  shape: { mark: false, lines: [] },
  base: 'a',
  sha256: 'x',
  modifiedAt: null,
  write: 'yes',
  draft: 'a',
  epoch: 0,
  busy: false,
  reading: false,
  reread: false,
  unconfirmed: null,
  note: null,
  conflict: null,
  ...over,
})
const problem = (over: Partial<EditProblem>): EditProblem => ({
  kind: 'refused',
  reason: null,
  detail: null,
  retry: () => undefined,
  ...over,
})

describe('the line beside Save', () => {
  it('says what is pending before what the last save did', () => {
    const saved = { how: 'saved' as const, lostAccess: null, leftover: null }
    expect(saveLineKey(ready())).toBe('net.edit.bar.clean')
    expect(saveLineKey(ready({ note: saved }))).toBe('net.edit.bar.saved')
    expect(saveLineKey(ready({ note: { ...saved, how: 'copied' } }))).toBe('net.edit.bar.copied')
    expect(saveLineKey(ready({ note: saved, draft: 'b' }))).toBe('net.edit.bar.dirty')
    expect(saveLineKey(ready({ busy: true, draft: 'b' }))).toBe('net.edit.bar.busy')
    expect(saveLineKey(ready({ busy: true, reading: true }))).toBe('net.edit.bar.reading')
  })
  it('never says "no changes" of a file nobody knows the state of', () => {
    expect(saveLineKey(ready({ unconfirmed: 'b' }))).toBe('net.edit.bar.uncertain')
  })
})

describe('a file that changed on the machine', () => {
  it('a deleted one can be copied or created again, never overwritten', () => {
    expect(conflictChoices({ current: null })).toEqual(['copy', 'create'])
  })
  it('one that can no longer be edited has no version to write over', () => {
    expect(conflictChoices({ current: { sha256: null, modifiedAt: 1 } })).toEqual([
      'copy',
      'reload',
    ])
  })
  it('else all three, the overwrite last', () => {
    expect(conflictChoices({ current: { sha256: 'y', modifiedAt: 1 } })).toEqual([
      'copy',
      'reload',
      'overwrite',
    ])
  })
  it('names the time today, the date before, and nothing when the machine did not say', () => {
    const now = new Date(2026, 7, 14, 15, 0).getTime()
    const at = (day: number) => ({
      sha256: 'y',
      modifiedAt: new Date(2026, 7, day, 14, 32).getTime(),
    })
    expect(savedWhen(at(14), now, 'it')).toEqual({ form: 'time', text: '14:32' })
    const before = savedWhen(at(12), now, 'it')
    expect(before?.form).toBe('date')
    expect(before?.text).toContain('2026')
    expect(savedWhen({ sha256: 'y', modifiedAt: null }, now, 'it')).toBeNull()
    for (const sentence of ['reloadHint', 'overwriteMessage'] as const)
      for (const when of [null, before, savedWhen(at(14), now, 'it')])
        expect(EN.strings[whenKey(sentence, when)]).toBeDefined()
  })
})

describe('a save that did not work', () => {
  it('always says that the text is still there', () => {
    for (const kind of ['refused', 'unknown', 'reload'] as const)
      expect(editProblemWords(problem({ kind })).noteKey).toBe('net.edit.stillHere')
  })
  it('an unknown outcome is never "not saved", and shows where the texts are', () => {
    const words = editProblemWords(problem({ kind: 'unknown', detail: 'at /etc/a.part' }))
    expect(words).toMatchObject({
      titleKey: 'net.problem.outcome.title',
      detail: 'at /etc/a.part',
      openDetail: true,
    })
  })
  it('a machine that refuses the write offers a copy', () => {
    const words = editProblemWords(problem({ reason: 'denied', detail: 'Permission denied' }))
    expect(words).toMatchObject({ bodyKey: 'net.problem.cause.deniedWrite', offerCopy: true })
    expect(editProblemWords(problem({ reason: 'unreachable' })).offerCopy).toBe(false)
  })
  it('has a sentence for every key', () => {
    const keys = [
      ...(['owner', 'group', 'owner-and-group', 'someone'] as const).map(lostAccessKey),
      ...(['refused', 'unknown', 'reload'] as const).flatMap((kind) => {
        const words = editProblemWords(problem({ kind, reason: 'denied' }))
        return [words.titleKey, words.bodyKey, words.noteKey]
      }),
    ]
    for (const key of keys) expect(EN.strings[key]).toBeDefined()
  })
})
