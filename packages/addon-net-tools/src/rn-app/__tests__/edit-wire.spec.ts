import { describe, expect, it, vi } from 'vitest'
import { openEdit, saveEdit, type SaveMode } from '../edit-wire.js'
import { READ_TIMEOUT_MS, SAVE_TIMEOUT_MS } from '../file-limits.js'
import { scriptedPlane, type ScriptedAnswer } from './fake-request.js'

const FILE = { hostId: 'h1', shareId: 's1', path: 'etc/app.conf' }
const SAVED = {
  kind: 'saved',
  path: 'etc/app.conf',
  name: 'app.conf',
  sha256: 'new',
  size: 3,
  modifiedAt: 5,
  ownerKept: true,
  leftover: null,
}
const save = async (answer: ScriptedAnswer, mode: SaveMode = { mode: 'copy' }) => {
  const plane = scriptedPlane([answer])
  return { result: await saveEdit(plane.deps, FILE, 'è\r\n', mode), sent: plane.sent()[0] }
}

describe('opening a text to edit', () => {
  it('answers the text exactly, its mark and line endings included', async () => {
    const body = JSON.stringify({
      kind: 'text',
      name: 'app.conf',
      text: '\ufeffa\r\n',
      sha256: 'x',
      size: 6,
      modifiedAt: null,
      write: 'yes',
    })
    const opened = await openEdit(scriptedPlane([{ status: 200, body }]).deps, FILE)
    expect(opened).toMatchObject({ kind: 'text', text: '\ufeffa\r\n', modifiedAt: null })
  })
  it('a refusal keeps its name and what the machine said', async () => {
    const body = JSON.stringify({ kind: 'refused', reason: 'too-large', detail: '300000 bytes' })
    expect(await openEdit(scriptedPlane([{ status: 413, body }]).deps, FILE)).toEqual({
      kind: 'refused',
      reason: 'too-large',
      detail: '300000 bytes',
    })
  })
})

describe('saving', () => {
  it('sends the whole text as bytes, over the version the person opened', async () => {
    const { sent } = await save(
      { status: 200, body: JSON.stringify(SAVED) },
      { mode: 'replace', expect: 'old' },
    )
    expect(sent).toMatchObject({ method: 'PUT', body: 'è\r\n', timeout: SAVE_TIMEOUT_MS })
    expect(sent?.headers['content-type']).toBe('application/octet-stream')
    expect(sent?.url).toContain('/edit/h1/s1?path=etc%2Fapp.conf&mode=replace&expect=old')
  })
  it('waits at least as long as the hub may take', () => {
    expect(SAVE_TIMEOUT_MS).toBeGreaterThanOrEqual(200_000)
  })
  it('saved: with who lost it, and "someone" for a word this app does not know', async () => {
    const lost = async (lostAccess: string | undefined) =>
      (await save({ status: 200, body: JSON.stringify({ ...SAVED, lostAccess }) })).result
    expect(await lost(undefined)).toMatchObject({ kind: 'saved', lostAccess: null })
    expect(await lost('group')).toMatchObject({ lostAccess: 'group' })
    expect(await lost('everybody')).toMatchObject({ lostAccess: 'someone' })
  })
  it('changed, and gone', async () => {
    const current = { sha256: null, size: 900_000, modifiedAt: 7 }
    expect(
      (await save({ status: 409, body: JSON.stringify({ kind: 'changed', current }) })).result,
    ).toEqual({ kind: 'changed', current })
    expect((await save({ status: 409, body: '{"kind":"changed","current":null}' })).result).toEqual(
      { kind: 'changed', current: null },
    )
  })
  it('refused: nothing was written', async () => {
    const body = '{"kind":"refused","reason":"denied","detail":"Permission denied"}'
    expect((await save({ status: 403, body })).result).toEqual({
      kind: 'refused',
      reason: 'denied',
      detail: 'Permission denied',
    })
    expect((await save({ status: 502, body: '{"reason":"unreachable"}' })).result).toMatchObject({
      kind: 'refused',
      reason: 'unreachable',
    })
    expect((await save({ status: 401, body: '' })).result).toMatchObject({ reason: 'http-401' })
  })
  it('never rejects: a request that could not even be made is not known either', async () => {
    const deps = {
      ...scriptedPlane([]).deps,
      request: () => {
        throw new Error('no request here')
      },
    }
    expect(await saveEdit(deps, FILE, 'x', { mode: 'copy' })).toEqual({
      kind: 'unknown',
      detail: null,
    })
  })
  it('opening a text gives up after its time', async () => {
    vi.useFakeTimers()
    try {
      const opening = openEdit(scriptedPlane([{ status: 0, end: 'never' }]).deps, FILE).catch(
        (err: unknown) => err,
      )
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
      expect(await opening).toMatchObject({ reason: 'timeout' })
    } finally {
      vi.useRealTimers()
    }
  })
  it('not known: the hub says so, the link broke, the time ran out, a gateway answered', async () => {
    const body = '{"kind":"refused","reason":"outcome-unknown","detail":"at /etc/a.part"}'
    expect((await save({ status: 502, body })).result).toEqual({
      kind: 'unknown',
      detail: 'at /etc/a.part',
    })
    for (const answer of [
      { status: 0, end: 'error' },
      { status: 0, end: 'timeout' },
      { status: 504, body: '<html>' },
      { status: 200, body: 'nonsense' },
    ] satisfies readonly ScriptedAnswer[])
      expect((await save(answer)).result).toEqual({ kind: 'unknown', detail: null })
  })
})
