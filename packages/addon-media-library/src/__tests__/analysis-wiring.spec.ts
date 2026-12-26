import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IMediaLibraryProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AnalysisGate } from '../analysis-gate.js'
import { createFilePlaneHandler } from '../file-plane.js'
import { withPlaybackSignal } from '../provider.js'
import { recordingLogger } from './helpers.js'

/** A window that is always open, so the only thing that can close the backlog is playback. */
function openAllDayGate(): AnalysisGate {
  return new AnalysisGate({
    now: () => Date.now(),
    settings: () => ({
      analysisWindowStart: '00:00',
      analysisWindowEnd: '00:00',
      analysisPauseStart: '',
      analysisPauseEnd: '',
    }),
    logger: recordingLogger(),
  })
}

const progressInput: Parameters<IMediaLibraryProvider['setProgress']>[0] = {
  itemId: 'arr-movies:m:7',
  positionMs: 1,
  durationMs: 2,
  updatedAt: 3,
  caller: { userId: 'u', isAdmin: false },
}

describe('what tells the analysis gate that someone is playing', () => {
  it('a progress write parks the backlog', async () => {
    const gate = openAllDayGate()
    expect(gate.backlogVerdict()).toEqual({ open: true })
    const written: string[] = []
    const base: Pick<IMediaLibraryProvider, 'setProgress' | 'openStream' | 'renewStream'> = {
      openStream: async () => null,
      renewStream: async () => ({ state: 'running', endReason: null, waitingFor: null }),
      setProgress: async (input) => {
        written.push(input.itemId)
        return { itemId: input.itemId, positionMs: 1, durationMs: 2, updatedAt: 3, watched: false }
      },
    }
    const wrapped = withPlaybackSignal(base, () => gate.notePlayback())
    await wrapped.setProgress(progressInput)
    expect(written).toEqual(['arr-movies:m:7'])
    expect(gate.backlogVerdict()).toEqual({ open: false, reason: 'playing' })
  })

  it.each(['openStream', 'renewStream'] as const)('%s parks the backlog', async (method) => {
    const gate = openAllDayGate()
    const base: Pick<IMediaLibraryProvider, 'setProgress' | 'openStream' | 'renewStream'> = {
      setProgress: async () => {
        throw new Error('not in this test')
      },
      openStream: async () => null,
      renewStream: async () => ({ state: 'running', endReason: null, waitingFor: null }),
    }
    const wrapped = withPlaybackSignal(base, () => gate.notePlayback())
    const caller = { userId: 'u', isAdmin: false }
    if (method === 'openStream')
      await wrapped.openStream({ itemId: 'm', clientId: 'c', player: 'ios', caller })
    else await wrapped.renewStream({ streamId: 's', caller })
    expect(gate.backlogVerdict()).toEqual({ open: false, reason: 'playing' })
  })

  it('a file stream open parks the backlog', async () => {
    const gate = openAllDayGate()
    const dir = mkdtempSync(join(tmpdir(), 'dominevo-analysis-wiring-'))
    const root = join(dir, 'library')
    mkdirSync(root)
    writeFileSync(join(root, 'movie.mkv'), Buffer.from('0123456789'))
    const handler = createFilePlaneHandler({
      lookup: async () => join(root, 'movie.mkv'),
      becameHidden: async () => false,
      roots: async () => [root],
      logger: recordingLogger(),
      onStream: () => gate.notePlayback(),
    })
    const server = createServer((req, res) => void handler(req, res, 'ann'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      expect(gate.backlogVerdict()).toEqual({ open: true })
      const response = await fetch(`http://127.0.0.1:${port}/arr-movies:m:7`)
      await response.arrayBuffer()
      expect(gate.backlogVerdict()).toEqual({ open: false, reason: 'playing' })
    } finally {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
