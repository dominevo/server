import { describe, expect, it } from 'vitest'
import { fileListMode, fileMenu } from '../net-file-menu.js'

const ids = (input: Parameters<typeof fileMenu>[0]): readonly string[] =>
  fileMenu(input).map((e) => e.id)

describe('the actions of one file row', () => {
  it('offers every action on a writable share, delete last and marked destructive', () => {
    const menu = fileMenu({ isFolder: false, canDownload: true, canWrite: true, clipboard: true })
    expect(menu.map((e) => e.id)).toEqual(['info', 'download', 'copy', 'move', 'rename', 'remove'])
    expect(menu.filter((e) => e.destructive).map((e) => e.id)).toEqual(['remove'])
  })
  it('never offers a download for a folder', () => {
    expect(ids({ isFolder: true, canDownload: true, canWrite: true, clipboard: true })).toEqual([
      'info',
      'copy',
      'move',
      'rename',
      'remove',
    ])
  })
  it('a read-only share keeps what does not write: info, download, copy', () => {
    expect(ids({ isFolder: false, canDownload: true, canWrite: false, clipboard: true })).toEqual([
      'info',
      'download',
      'copy',
    ])
  })
  it('without a clipboard there is no copy or move, and without bytes no download', () => {
    expect(ids({ isFolder: false, canDownload: false, canWrite: true, clipboard: false })).toEqual([
      'info',
      'rename',
      'remove',
    ])
  })
})

describe('opening, sharing and editing', () => {
  const all = { canOpen: true, canShare: true, canEdit: true, canDownload: true, clipboard: true }
  it('come first, then the actions there were, in the order they had', () => {
    expect(ids({ ...all, isFolder: false, canWrite: true })).toEqual([
      'open',
      'share',
      'edit',
      'info',
      'download',
      'copy',
      'move',
      'rename',
      'remove',
    ])
  })
  it('are never offered for a folder', () => {
    expect(ids({ ...all, isFolder: true, canWrite: true })).not.toContain('open')
    expect(ids({ ...all, isFolder: true, canWrite: true })).not.toContain('share')
    expect(ids({ ...all, isFolder: true, canWrite: true })).not.toContain('edit')
  })
  it('a read-only share keeps Open and Share', () => {
    expect(ids({ ...all, isFolder: false, canWrite: false, canEdit: false })).toEqual([
      'open',
      'share',
      'info',
      'download',
      'copy',
    ])
  })
})

describe('with a second pane on another machine', () => {
  it('offers a direct copy and move to it, right after the clipboard ones', () => {
    expect(
      ids({ isFolder: false, canDownload: true, canWrite: true, clipboard: true, otherPane: true }),
    ).toEqual(['info', 'download', 'copy', 'move', 'copyOther', 'moveOther', 'rename', 'remove'])
  })
  it('a read-only share can be copied from, never moved from', () => {
    expect(
      ids({ isFolder: true, canDownload: true, canWrite: false, clipboard: true, otherPane: true }),
    ).toEqual(['info', 'copy', 'copyOther'])
  })
  it('offers neither without a second pane', () => {
    expect(ids({ isFolder: false, canDownload: false, canWrite: false, clipboard: true })).toEqual([
      'info',
      'copy',
    ])
  })
})

describe('a viewer without the action sheet', () => {
  it('keeps the rows, and their menu, at every width: a table would leave a file with no actions', () => {
    expect(fileListMode(true, false)).toBe('rows')
    expect(fileListMode(false, false)).toBe('auto')
  })
  it('with the action sheet a wide window gets the table', () => {
    expect(fileListMode(true, true)).toBe('auto')
  })
})
