import { describe, expect, it } from 'vitest'
import {
  createEditStore,
  holdsWork,
  isDirty,
  isUncertain,
  type EditProblem,
  type EditState,
  type ReadyEdit,
} from '../edit-store.js'
import type { NewMarks } from '../edit-marks.js'
import type { EditOpened, SaveAnswer, SaveMode } from '../edit-wire.js'

const TARGET = { path: 'etc/config.yml', name: 'config.yml' }
const file = (text: string, sha256: string, modifiedAt: number | null = 100): EditOpened => ({
  kind: 'text',
  name: TARGET.name,
  text,
  sha256,
  size: text.length,
  modifiedAt,
  write: 'yes',
})
const savedAs = (sha256: string, over: Partial<Extract<SaveAnswer, { kind: 'saved' }>> = {}) =>
  ({
    kind: 'saved',
    ...TARGET,
    sha256,
    size: 1,
    modifiedAt: 200,
    lostAccess: null,
    leftover: null,
    ...over,
  }) satisfies SaveAnswer

interface Sent {
  readonly path: string
  readonly text: string
  readonly mode: SaveMode
}

/** The machine answers from two scripts, one per kind of call; running out of either fails the test. */
function setup(
  opens: readonly (EditOpened | Error | Promise<EditOpened>)[],
  saves: readonly SaveAnswer[],
  accept = false,
) {
  const asked: NewMarks[] = []
  const sent: Sent[] = []
  const problems: EditProblem[] = []
  const landed: string[] = []
  let opened = 0
  const store = createEditStore({
    target: TARGET,
    open: async () => {
      const next = opens[opened]
      opened += 1
      if (next === undefined) throw new Error('unexpected open')
      if (next instanceof Error) throw next
      return next
    },
    save: async (path, text, mode) => {
      const next = saves[sent.length]
      sent.push({ path, text, mode })
      if (next === undefined) throw new Error('unexpected save')
      return next
    },
    onSaved: (answer, how) => landed.push(`${how}:${answer.path}`),
    onProblem: (problem) => problems.push(problem),
    acceptMarks: async (found) => {
      asked.push(found)
      return accept
    },
  })
  const ready = (): ReadyEdit => {
    const state: EditState = store.get()
    if (state.phase !== 'ready') throw new Error(`the editor is ${state.phase}`)
    return state
  }
  return { store, ready, sent, problems, landed, asked, opens: () => opened }
}

const refused = (reason: string): EditOpened & SaveAnswer => ({
  kind: 'refused',
  reason,
  detail: null,
})

describe('a draft and one save', () => {
  it('nothing is written until Save, and then the whole text with its own endings', async () => {
    const e = setup([file('\ufeffa\r\nb\r\n', 's1')], [savedAs('s2')])
    await e.store.load()
    expect(isDirty(e.store.get())).toBe(false)
    e.store.write('a\nB\n')
    expect(isDirty(e.store.get())).toBe(true)
    expect(e.sent).toEqual([])
    await e.store.save()
    expect(e.sent).toEqual([
      { path: TARGET.path, text: '\ufeffa\r\nB\r\n', mode: { mode: 'replace', expect: 's1' } },
    ])
    expect(isDirty(e.store.get())).toBe(false)
    expect(e.ready()).toMatchObject({ sha256: 's2', note: { how: 'saved' }, busy: false })
    expect(e.landed).toEqual(['saved:etc/config.yml'])
  })
  it('Discard goes back to what the machine holds and restarts the field', async () => {
    const e = setup([file('a', 's1')], [])
    await e.store.load()
    e.store.write('b')
    e.store.discard()
    expect(e.ready()).toMatchObject({ draft: 'a', epoch: 1 })
  })
  it('the next save expects what the last one wrote', async () => {
    const e = setup([file('a', 's1')], [savedAs('s2'), savedAs('s3')])
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    e.store.write('c')
    await e.store.save()
    expect(e.sent[1]?.mode).toEqual({ mode: 'replace', expect: 's2' })
  })
  it('what is typed while a save runs stays a draft', async () => {
    const e = setup([file('a', 's1')], [savedAs('s2')])
    await e.store.load()
    e.store.write('b')
    const saving = e.store.save()
    expect(holdsWork(e.store.get())).toBe(true)
    e.store.write('bc')
    await e.store.save()
    await saving
    expect(e.sent).toHaveLength(1)
    expect(e.ready()).toMatchObject({ base: 'b', draft: 'bc', busy: false })
    expect(isDirty(e.store.get())).toBe(true)
  })
  it('a file that did not open says why, and opens on the next try', async () => {
    const e = setup([refused('not-text'), file('a', 's1')], [])
    await e.store.load()
    expect(e.store.get()).toMatchObject({ phase: 'refused', reason: 'not-text' })
    await e.store.load()
    expect(e.ready().draft).toBe('a')
  })
  it('a leftover copy and who lost the file are kept to be said', async () => {
    const e = setup(
      [file('a', 's1')],
      [savedAs('s2', { lostAccess: 'group', leftover: '/etc/x.part' })],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    expect(e.ready().note).toEqual({ how: 'saved', lostAccess: 'group', leftover: '/etc/x.part' })
  })
})

describe('the file changed meanwhile', () => {
  const current = { sha256: 'theirs', size: 9, modifiedAt: 300 }
  const changed = async (saves: readonly SaveAnswer[], opens: readonly EditOpened[] = []) => {
    const e = setup([file('a', 's1'), ...opens], [{ kind: 'changed', current }, ...saves])
    await e.store.load()
    e.store.write('mine')
    await e.store.save()
    return e
  }
  it('nothing is written, the draft stays and a choice is asked', async () => {
    const e = await changed([])
    expect(e.ready()).toMatchObject({ draft: 'mine', busy: false, conflict: { current } })
    expect(e.problems).toEqual([])
  })
  it('overwrite expects the version the person was told about', async () => {
    const e = await changed([savedAs('s2')])
    await e.store.overwrite()
    expect(e.sent[1]?.mode).toEqual({ mode: 'replace', expect: 'theirs' })
    expect(e.ready().conflict).toBeNull()
  })
  it('a dismissed choice does not become a force: the next save still expects the opened one', async () => {
    const e = await changed([{ kind: 'changed', current }])
    e.store.dismissConflict()
    await e.store.overwrite()
    expect(e.sent).toHaveLength(1)
    await e.store.save()
    expect(e.sent[1]?.mode).toEqual({ mode: 'replace', expect: 's1' })
  })
  it('as a copy: the editor goes on with the copy', async () => {
    const copy = { path: 'etc/config (copy).yml', name: 'config (copy).yml' }
    const e = await changed([savedAs('s2', copy), savedAs('s3', copy)])
    await e.store.saveCopy()
    expect(e.ready()).toMatchObject({ target: copy, note: { how: 'copied' }, conflict: null })
    e.store.write('more')
    await e.store.save()
    expect(e.sent[2]).toMatchObject({ path: copy.path, mode: { mode: 'replace', expect: 's2' } })
  })
  it('reload shows the machine version and drops the draft', async () => {
    const e = await changed([], [file('theirs', 'theirs', 300)])
    await e.store.load()
    expect(e.ready()).toMatchObject({ draft: 'theirs', epoch: 1, conflict: null })
    expect(isDirty(e.store.get())).toBe(false)
  })
  it('a reload that does not answer keeps the draft', async () => {
    const e = await changed([], [refused('unreachable')])
    await e.store.load()
    expect(e.ready()).toMatchObject({ draft: 'mine', busy: false })
    expect(e.problems[0]).toMatchObject({ kind: 'reload', reason: 'unreachable' })
  })
  it('a file too long to edit now cannot be overwritten', async () => {
    const e = setup(
      [file('a', 's1')],
      [{ kind: 'changed', current: { sha256: null, size: 900_000, modifiedAt: 1 } }],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    await e.store.overwrite()
    expect(e.sent).toHaveLength(1)
  })
  it('a deleted file is created again', async () => {
    const e = setup([file('a', 's1')], [{ kind: 'changed', current: null }, savedAs('s2')])
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    expect(e.ready().conflict).toEqual({ current: null })
    await e.store.createAgain()
    expect(e.sent[1]?.mode).toEqual({ mode: 'create' })
  })
})

describe('a save nobody answered for', () => {
  const lost: SaveAnswer = { kind: 'unknown', detail: 'the text may be at /etc/a.part' }
  const unknown = async (
    opens: readonly (EditOpened | Error | Promise<EditOpened>)[],
    saves: readonly SaveAnswer[] = [],
  ) => {
    const e = setup([file('a', 's1'), ...opens], [lost, ...saves])
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    return e
  }
  it('keeps the text and says what is known', async () => {
    const e = await unknown([])
    expect(e.ready()).toMatchObject({ draft: 'b', busy: false, reread: true })
    expect(e.problems[0]).toMatchObject({ kind: 'unknown', detail: lost.detail })
  })
  it('it had gone through: the file is read, and nothing is written twice', async () => {
    const e = await unknown([file('b', 's2')])
    await e.store.save()
    expect(e.sent).toHaveLength(1)
    expect(e.ready()).toMatchObject({ sha256: 's2', reread: false, note: { how: 'saved' } })
    expect(isDirty(e.store.get())).toBe(false)
  })
  it('it had gone through and the person typed on: their own save is no conflict', async () => {
    const e = await unknown([file('b', 's2')], [savedAs('s3')])
    e.store.write('bc')
    await e.store.save()
    expect(e.sent[1]).toMatchObject({ text: 'bc', mode: { mode: 'replace', expect: 's2' } })
    expect(e.ready().conflict).toBeNull()
  })
  it('it had not: saved over the version that was opened', async () => {
    const e = await unknown([file('a', 's1')], [savedAs('s2')])
    await e.store.save()
    expect(e.sent[1]?.mode).toEqual({ mode: 'replace', expect: 's1' })
  })
  it('somebody else wrote: a choice, and nothing is written', async () => {
    const e = await unknown([file('other', 's9', 300)])
    await e.store.save()
    expect(e.sent).toHaveLength(1)
    expect(e.ready().conflict?.current).toMatchObject({ sha256: 's9', modifiedAt: 300 })
  })
  it('the file is gone, or too long now', async () => {
    const gone = await unknown([refused('not-found')])
    await gone.store.save()
    expect(gone.ready().conflict).toEqual({ current: null })
    const long = await unknown([refused('too-large')])
    await long.store.save()
    expect(long.ready().conflict?.current).toMatchObject({ sha256: null })
  })
  it('the file cannot be read either: nothing is written and it is read first again', async () => {
    const e = await unknown([new Error('network'), file('a', 's1')], [savedAs('s2')])
    await e.store.save()
    expect(e.sent).toHaveLength(1)
    expect(e.ready()).toMatchObject({ busy: false, reread: true, draft: 'b' })
    e.problems[1]?.retry()
    await new Promise((done) => setTimeout(done, 0))
    expect(e.sent).toHaveLength(2)
  })
  const never = new Promise<EditOpened>(() => undefined)
  it('while the file is being read a copy can be saved, and the read then says nothing', async () => {
    const late: { answer: (opened: EditOpened) => void } = { answer: () => undefined }
    const reading = new Promise<EditOpened>((done) => {
      late.answer = done
    })
    const copy = { path: 'etc/config (copy).yml', name: 'config (copy).yml' }
    const e = await unknown([reading], [savedAs('s2', copy)])
    const saving = e.store.save()
    expect(e.ready()).toMatchObject({ busy: true, reading: true })
    await e.store.saveCopy()
    expect(e.sent[1]).toMatchObject({ text: 'b', mode: { mode: 'copy' } })
    late.answer(file('other', 's9'))
    await saving
    expect(e.ready()).toMatchObject({ target: copy, busy: false, reading: false, conflict: null })
    expect(e.sent).toHaveLength(2)
  })
  it('an ordinary save still waits for the read', async () => {
    const e = await unknown([never])
    void e.store.save()
    await e.store.save()
    expect(e.opens()).toBe(2)
    expect(e.sent).toHaveLength(1)
  })
  it('a check that fails says that nothing is known, not that nothing was saved', async () => {
    const e = await unknown([new Error('timeout')])
    await e.store.save()
    expect(e.problems[1]).toMatchObject({ kind: 'unchecked' })
    expect(e.ready()).toMatchObject({ busy: false, reading: false })
  })
  it('Discard reads the machine: it may hold the new text', async () => {
    const e = await unknown([file('b', 's2')])
    e.store.discard()
    await new Promise((done) => setTimeout(done, 0))
    expect(e.ready()).toMatchObject({ base: 'b', draft: 'b', sha256: 's2', unconfirmed: null })
  })
  it('Discard with a machine that does not answer keeps the text and the doubt', async () => {
    const e = await unknown([refused('unreachable')])
    e.store.discard()
    await new Promise((done) => setTimeout(done, 0))
    expect(e.ready()).toMatchObject({ draft: 'b', busy: false })
    expect(isUncertain(e.store.get())).toBe(true)
  })
  it('Retry reads the file first as well, after an overwrite too', async () => {
    const e = setup(
      [file('a', 's1'), file('b', 's2')],
      [{ kind: 'changed', current: { sha256: 'x', size: 1, modifiedAt: 1 } }, lost],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    await e.store.overwrite()
    e.problems[0]?.retry()
    await new Promise((done) => setTimeout(done, 0))
    expect(e.sent).toHaveLength(2)
    expect(e.ready().note?.how).toBe('saved')
  })
})

describe('marks the phone may have typed', () => {
  it('are asked about before the first write, and a no writes nothing and changes nothing', async () => {
    const e = setup([file('a: "x"', 's1')], [])
    await e.store.load()
    e.store.write('a: \u201cx\u201d')
    await e.store.save()
    await e.store.saveCopy()
    expect(e.asked).toHaveLength(2)
    expect(e.sent).toEqual([])
    expect(e.ready()).toMatchObject({ draft: 'a: \u201cx\u201d', busy: false })
  })
  it('a yes saves the text as it is, and the same text is not asked about twice', async () => {
    const e = setup([file('a', 's1')], [refused('denied'), savedAs('s2')], true)
    await e.store.load()
    e.store.write('\u2014a')
    await e.store.save()
    await e.store.save()
    expect(e.asked).toHaveLength(1)
    expect(e.sent.map((s) => s.text)).toEqual(['\u2014a', '\u2014a'])
  })
})

describe('the smaller cases', () => {
  it('a save that breaks in an unforeseen way does not leave the editor busy', async () => {
    const e = setup([file('a', 's1')], [])
    await e.store.load()
    e.store.write('b')
    await expect(e.store.save()).rejects.toThrow('unexpected save')
    expect(e.ready()).toMatchObject({ draft: 'b', busy: false })
  })
  it('a save with no time is followed by a read before the next one', async () => {
    const e = setup(
      [file('a', 's1'), file('b', 's2', 500)],
      [savedAs('s2', { modifiedAt: null }), savedAs('s3')],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    e.store.write('c')
    await e.store.save()
    expect(e.opens()).toBe(2)
    expect(e.sent[1]?.mode).toEqual({ mode: 'replace', expect: 's2' })
  })
  it('"create again" on a name that is taken by our own text is a save', async () => {
    const e = setup(
      [file('a', 's1'), file('b', 's2')],
      [{ kind: 'changed', current: null }, refused('exists')],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    await e.store.createAgain()
    expect(e.ready()).toMatchObject({ sha256: 's2', busy: false, note: { how: 'saved' } })
  })
  it('on a name taken by another text it is a choice', async () => {
    const e = setup(
      [file('a', 's1'), file('zz', 's9')],
      [{ kind: 'changed', current: null }, refused('exists')],
    )
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    await e.store.createAgain()
    expect(e.ready()).toMatchObject({ busy: false, conflict: { current: { sha256: 's9' } } })
  })
  it('a refused write keeps the text, names the cause and can be tried again', async () => {
    const e = setup([file('a', 's1')], [refused('denied'), savedAs('s2')])
    await e.store.load()
    e.store.write('b')
    await e.store.save()
    expect(e.ready()).toMatchObject({ draft: 'b', busy: false, reread: false })
    expect(e.problems[0]).toMatchObject({ kind: 'refused', reason: 'denied' })
    e.problems[0]?.retry()
    await new Promise((done) => setTimeout(done, 0))
    expect(e.ready().sha256).toBe('s2')
  })
})
