import { describe, expect, it } from 'vitest'
import { fileMenu } from '../net-file-menu.js'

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
