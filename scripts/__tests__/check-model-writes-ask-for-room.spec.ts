import { describe, expect, it } from 'vitest'
import { findRoomlessWrites } from '../check-model-writes-ask-for-room.ts'

const callsIn = (content: string, rel = 'packages/addon-x/src/a.ts') =>
  findRoomlessWrites([{ rel, content }]).map(({ line, call }) => `${line}:${call}`)

describe('model writes ask for room', () => {
  it('names each write that carries no room', () => {
    const content = [
      "await ensureModel(dir, entry, 'onnx')",
      "await ensureModel(dir, entry, 'onnx', onProgress)",
      'new ModelDownloadService(dir, catalog, logger)',
      'await downloadFile(url, dest)',
      'await downloadFile(url, dest, { onProgress })',
    ].join('\n')
    expect(callsIn(content)).toEqual([
      '1:ensureModel',
      '2:ensureModel',
      '3:ModelDownloadService',
      '4:downloadFile',
      '5:downloadFile',
    ])
  })

  it('accepts a write that carries one', () => {
    const content = [
      "await ensureModel(dir, entry, 'onnx', undefined, room)",
      'new ModelDownloadService(dir, catalog, logger, roomOf)',
      'await downloadFile(url, dest, { beforeWrite: roomBeforeWrite(room) })',
      'await downloadFile(url, dest, { onProgress, beforeWrite })',
    ].join('\n')
    expect(callsIn(content)).toEqual([])
  })

  it('leaves the downloader itself out', () => {
    const own = 'packages/system/src/download/model-downloader.ts'
    expect(callsIn('await downloadFile(url, dest)', own)).toEqual([])
  })
})
