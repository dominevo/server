// @vitest-environment jsdom
/** What the editor says and offers while it is not known whether the text is on the machine. */
import React, { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditOpened, SaveAnswer } from '../edit-wire.js'
import { draw, DRAWN, piece, press, settle } from './host-fakes.js'

const read = vi.fn<() => Promise<EditOpened>>()
const save = vi.fn<(...sent: readonly unknown[]) => Promise<SaveAnswer>>()
vi.mock('react-native', async () => (await import('./host-fakes.js')).nativeFake)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-fakes.js')).kitFake)
vi.mock('../edit-wire.js', async (original) => ({
  ...(await original<object>()),
  openEdit: () => read(),
  saveEdit: (...sent: readonly unknown[]) => save(...sent),
}))
vi.mock('../net-api.js', () => ({ useNetActions: () => ({}) }))
vi.mock('../NetProblem.js', () => ({ useProblem: () => () => undefined }))
vi.mock('../FileFrame.js', () => ({ FileFailed: () => null, FileSkeleton: () => null }))
vi.mock('../NetUi.js', () => ({
  ActionButton: piece('ActionButton'),
  PushedFrame: piece('PushedFrame'),
}))
vi.mock('../use-net-t.js', () => ({
  useNetT: () => (key: string) => key,
  useNetLanguage: () => 'en',
}))

import { FileEditor } from '../FileEditor.js'
import { OpenFilesProvider, useOpenFiles } from '../OpenFiles.js'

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
const ON_MACHINE: EditOpened = {
  kind: 'text',
  name: 'a.yml',
  text: 'a',
  sha256: 's1',
  size: 1,
  modifiedAt: 1,
  write: 'yes',
}
const opener: { edit: () => void } = { edit: () => undefined }
function Page(): React.JSX.Element | null {
  const files = useOpenFiles()
  opener.edit = () => files?.edit(FILE)
  if (files === null || files.editor === null) return null
  return React.createElement(FileEditor, { files, file: FILE, store: files.editor })
}

beforeEach(async () => {
  read
    .mockReset()
    .mockResolvedValueOnce(ON_MACHINE)
    .mockReturnValue(new Promise(() => undefined))
  save.mockReset().mockResolvedValue({ kind: 'unknown', detail: null })
  draw(() => React.createElement(OpenFilesProvider, null, React.createElement(Page)))
  act(() => opener.edit())
  await settle()
})

describe('a save nobody answered for', () => {
  it('offers a copy, and the copy is written even while the file is being read again', async () => {
    expect(DRAWN.has('ActionButton')).toBe(false)
    press('TextInput', 'onChangeText', 'b')
    press('SaveDiscardBar', 'onSave')
    await settle()
    expect(DRAWN.get('ActionButton')).toMatchObject({ label: 'net.edit.saveCopy', disabled: false })
    // Save again reads the file first, and that read never answers.
    press('SaveDiscardBar', 'onSave')
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
    expect(DRAWN.get('ActionButton')).toMatchObject({ disabled: false })
    press('ActionButton', 'onPress')
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
  })
  it('keeps Discard within reach though the text is back as it was', async () => {
    press('TextInput', 'onChangeText', 'b')
    press('SaveDiscardBar', 'onSave')
    await settle()
    press('TextInput', 'onChangeText', 'a')
    expect(DRAWN.get('SaveDiscardBar')).toMatchObject({ dirty: true })
  })
})
