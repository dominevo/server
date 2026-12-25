// @vitest-environment jsdom
/** Leaving a text with changes asks, whoever asks to leave; and an older viewer has no file screens at all. */
import React, { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditOpened, SaveAnswer } from '../edit-wire.js'
import { draw, PERSON, settle } from './host-fakes.js'

const save = vi.fn<() => Promise<SaveAnswer>>()
const opened: EditOpened = {
  kind: 'text',
  name: 'a.yml',
  text: 'a',
  sha256: 's1',
  size: 1,
  modifiedAt: 1,
  write: 'yes',
}
vi.mock('react-native', async () => (await import('./host-fakes.js')).nativeFake)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-fakes.js')).kitFake)
vi.mock('../edit-wire.js', async (original) => ({
  ...(await original<object>()),
  openEdit: () => Promise.resolve(opened),
  saveEdit: () => save(),
}))
vi.mock('../net-api.js', () => ({ useNetActions: () => ({}) }))
vi.mock('../NetProblem.js', () => ({ useProblem: () => () => undefined }))
vi.mock('../use-net-t.js', () => ({ useNetT: () => (key: string) => key }))

import { OpenFilesProvider, useOpenFiles, type OpenFiles } from '../OpenFiles.js'

const FILE = {
  address: { hostId: 'h1', shareId: 's1', path: 'a.yml' },
  name: 'a.yml',
  size: 1,
  modifiedAt: 1,
  permissions: null,
  hostLabel: 'Host',
  shareLabel: 'Share',
  readOnly: false,
}
const held: { files: OpenFiles | null } = { files: null }
function Probe(): null {
  held.files = useOpenFiles()
  return null
}
const files = (): OpenFiles => {
  if (held.files === null) throw new Error('no file screens')
  return held.files
}
async function editing(draft: string): Promise<void> {
  draw(() => React.createElement(OpenFilesProvider, null, React.createElement(Probe)))
  act(() => files().edit(FILE))
  await settle()
  act(() => files().editor?.write(draft))
}

beforeEach(() => {
  PERSON.asked.mockReset()
  PERSON.answer = true
})

describe('leaving a text', () => {
  it('with changes, Back asks: a no stays with the text, a yes leaves', async () => {
    await editing('b')
    PERSON.answer = false
    act(() => files().back())
    await settle()
    expect(PERSON.asked).toHaveBeenCalledTimes(1)
    expect(files().editor?.get()).toMatchObject({ draft: 'b' })
    PERSON.answer = true
    act(() => files().back())
    await settle()
    expect(files().state).toBeNull()
  })
  it('another machine, section or file asks as well, and goes on only after a yes', async () => {
    await editing('b')
    const go = vi.fn()
    PERSON.answer = false
    act(() => files().whenFree(go))
    await settle()
    act(() => files().open({ ...FILE, name: 'b.yml' }))
    await settle()
    expect(PERSON.asked).toHaveBeenCalledTimes(2)
    expect(go).not.toHaveBeenCalled()
    expect(files().state?.file.name).toBe('a.yml')
    PERSON.answer = true
    act(() => files().whenFree(go))
    await settle()
    expect(go).toHaveBeenCalledTimes(1)
  })
  it('asks while a save has not answered, though nothing else changed', async () => {
    save.mockReturnValue(new Promise(() => undefined))
    await editing('b')
    act(() => void files().editor?.save())
    act(() => files().back())
    await settle()
    expect(PERSON.asked).toHaveBeenCalledTimes(1)
  })
  it('with nothing to lose nobody is asked', async () => {
    await editing('a')
    act(() => files().back())
    await settle()
    expect(PERSON.asked).not.toHaveBeenCalled()
    expect(files().state).toBeNull()
  })
  it('curly quotes are asked about before anything is written', async () => {
    save.mockReset()
    await editing('\u201ca\u201d')
    PERSON.answer = false
    act(() => void files().editor?.save())
    await settle()
    expect(PERSON.asked).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
  })
})
