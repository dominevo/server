import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'

import { FakeFfmpegChild, makeSpawnFn } from '../../../__tests__/support/spawn-fake-child.js'
import { JpegFrameChild } from '../jpeg-frame-child.js'
import { JpegFramePlane } from '../jpeg-frame-plane.js'

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

describe('JpegFrameChild — a start that never produced a frame', () => {
  it('is killed by the first-frame timeout WITHOUT being reported as a live death', async () => {
    const log = logger()
    const onChildExit = vi.fn()
    const spawned = new FakeFfmpegChild(false)
    const child = new JpegFrameChild(
      {
        logger: log,
        ffmpegBinaryPath: 'ffmpeg',
        spawnFn: makeSpawnFn({ spawnArgs: [] }, () => spawned),
        firstFrameTimeoutMs: 20,
        onChildExit,
      },
      {
        sourceId: 'egress:1',
        deviceId: 101,
        sourceUrl: 'rtsp://x',
        width: 320,
        fps: 2,
        plane: new JpegFramePlane(),
      },
    )
    await expect(child.start()).rejects.toThrow(/no frame within/)
    expect(spawned.killed).toBe(true)
    // The kill's exit event has fired by now (the fake emits it synchronously).
    expect(onChildExit).not.toHaveBeenCalled()
    expect(log.warn).not.toHaveBeenCalledWith(
      'jpeg live child: ffmpeg exited while live',
      expect.anything(),
    )
  })
})
