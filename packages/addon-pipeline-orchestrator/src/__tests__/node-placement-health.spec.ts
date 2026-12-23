import { describe, expect, it } from 'vitest'
import {
  type DecodeJournalPosition,
  NodeDecodeFailureLedger,
} from '../node-decode-failure-ledger.js'
import {
  decodeFailedCameraLine,
  NodePlacementHealth,
  type PlacementEpisodeStore,
} from '../node-placement-health.js'
import type { PlacementEpisodesBlob } from '../orchestrator-store-schemas.js'

const MIN = 60_000

interface Rig {
  readonly health: NodePlacementHealth
  readonly ledger: NodeDecodeFailureLedger
  readonly positions: Map<string, DecodeJournalPosition>
  readonly disk: {
    blob: PlacementEpisodesBlob
    writes: number
    failRead: boolean
    failWrite: boolean
  }
  advance(ms: number): void
}

function rig(existing: PlacementEpisodesBlob = {}): Rig {
  let t = 10_000_000
  const disk = { blob: existing, writes: 0, failRead: false, failWrite: false }
  const store: PlacementEpisodeStore = {
    read: async () => {
      if (disk.failRead) throw new Error('store unavailable')
      return disk.blob
    },
    write: async (next) => {
      if (disk.failWrite) throw new Error('store unavailable')
      disk.blob = next
      disk.writes += 1
    },
  }
  const ledger = new NodeDecodeFailureLedger(() => t)
  const positions = new Map<string, DecodeJournalPosition>()
  const health = new NodePlacementHealth({ now: () => t, ledger, store, positions })
  return {
    health,
    ledger,
    positions,
    disk,
    advance: (ms) => {
      t += ms
    },
  }
}

const excludeTwoCameras = (r: Rig, couldNotExclude = false) => {
  r.ledger.observe('mac', 1, 'no-first-frame')
  const transition = r.ledger.observe('mac', 2, 'no-first-frame')
  if (transition?.kind !== 'excluded') throw new Error('expected an exclusion')
  r.health.noteExcluded('mac', transition, { couldNotExclude, backend: 'videotoolbox' })
}

describe('NodePlacementHealth — the open decode episode', () => {
  it('is persisted with its reason, since, step, until and the cameras', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    r.positions.set('mac', { epoch: 'e1', seq: 9 })
    await r.health.sync()
    expect(r.disk.blob['mac']).toEqual({
      reason: 'decode-failed',
      since: 10_000_000,
      step: 1,
      until: 10_000_000 + 2 * MIN,
      movedDeviceIds: [1, 2],
      couldNotExclude: false,
      backend: 'videotoolbox',
      epoch: 'e1',
      seq: 9,
    })
  })

  it('survives an orchestrator restart: same step, still excluded, and the journal resumes where it stopped', async () => {
    const first = rig()
    await first.health.restore()
    excludeTwoCameras(first)
    first.positions.set('mac', { epoch: 'e1', seq: 9 })
    await first.health.sync()

    const second = rig(first.disk.blob)
    await second.health.restore()
    expect(second.ledger.isExcluded('mac')).toBe(true)
    expect(second.positions.get('mac')).toEqual({ epoch: 'e1', seq: 9 })
    // The next failure after the window is step 2 and does NOT notify again.
    second.advance(2 * MIN)
    expect(second.ledger.observe('mac', 1, 'no-first-frame')).toMatchObject({
      step: 2,
      firstOfEpisode: false,
    })
  })

  it('is removed once a session decodes a first frame', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    await r.health.sync()
    r.ledger.observe('mac', 1, 'first-frame')
    await r.health.sync()
    expect(r.disk.blob).toEqual({})
  })

  it('is removed when the journal epoch changed (the node restarted)', async () => {
    const r = rig({
      mac: {
        reason: 'decode-failed',
        since: 1,
        step: 2,
        until: 10_000_000 + MIN,
        epoch: 'old',
        seq: 4,
      },
    })
    await r.health.restore()
    expect(r.ledger.isExcluded('mac')).toBe(true)
    r.ledger.forget('mac')
    await r.health.sync()
    expect(r.disk.blob).toEqual({})
  })

  it('writes nothing when nothing changed', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    await r.health.sync()
    await r.health.sync()
    expect(r.disk.writes).toBe(1)
  })

  it('a failed write is retried at the next sync, never dropped', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    r.disk.failWrite = true
    await r.health.sync()
    expect(r.disk.writes).toBe(0)
    r.disk.failWrite = false
    await r.health.sync()
    expect(r.disk.writes).toBe(1)
  })

  it('later windows extend the same episode: since stays, the cameras are the union, the step grows', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    r.advance(2 * MIN)
    const next = r.ledger.observe('mac', 3, 'no-first-frame')
    if (next?.kind !== 'excluded') throw new Error('expected an exclusion')
    r.health.noteExcluded('mac', next, { couldNotExclude: false, backend: 'videotoolbox' })
    await r.health.sync()
    expect(r.disk.blob['mac']).toMatchObject({
      since: 10_000_000,
      step: 2,
      until: 10_000_000 + 2 * MIN + 4 * MIN,
      movedDeviceIds: [1, 2, 3],
    })
  })
})

describe('NodePlacementHealth — the read', () => {
  it('answers [] when every node is healthy', async () => {
    const r = rig()
    expect(await r.health.read()).toEqual([])
  })

  it('reports a decode-failed node with its window', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    expect(await r.health.read()).toEqual([
      {
        nodeId: 'mac',
        issues: [
          {
            kind: 'decode-failed',
            since: 10_000_000,
            until: 10_000_000 + 2 * MIN,
            excluded: true,
            step: 1,
            couldNotExclude: false,
            deviceIds: [1, 2],
          },
        ],
      },
    ])
  })

  it('once the window ended the node is readmitted and retried, still reported', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    r.advance(3 * MIN)
    const entries = await r.health.read()
    expect(entries?.[0]?.issues[0]).toMatchObject({ excluded: false, step: 1 })
  })

  it('a node that could not be excluded is reported as not excluded', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r, true)
    const entries = await r.health.read()
    expect(entries?.[0]?.issues[0]).toMatchObject({ excluded: false, couldNotExclude: true })
  })

  it('reports a node with no usable inference device, since when it was first seen', async () => {
    const r = rig()
    r.health.noteInferenceUsable('gpu', false)
    r.advance(MIN)
    r.health.noteInferenceUsable('gpu', false)
    expect(await r.health.read()).toEqual([
      {
        nodeId: 'gpu',
        issues: [
          {
            kind: 'no-eligible-device',
            since: 10_000_000,
            until: null,
            excluded: true,
            step: null,
            couldNotExclude: false,
            deviceIds: [],
          },
        ],
      },
    ])
    r.health.noteInferenceUsable('gpu', true)
    expect(await r.health.read()).toEqual([])
  })

  it('a node can carry both issues', async () => {
    const r = rig()
    await r.health.restore()
    excludeTwoCameras(r)
    r.health.noteInferenceUsable('mac', false)
    const entries = await r.health.read()
    expect(entries?.[0]?.issues.map((i) => i.kind)).toEqual(['decode-failed', 'no-eligible-device'])
  })

  it('a read that could not load the episodes is null, never an empty list', async () => {
    const r = rig()
    r.disk.failRead = true
    expect(await r.health.read()).toBeNull()
    // and it recovers on its own once the store answers
    r.disk.failRead = false
    expect(await r.health.read()).toEqual([])
  })

  it('a failed restore leaves the ledger empty and the sync does not wipe the stored episodes', async () => {
    const stored: PlacementEpisodesBlob = {
      mac: { reason: 'decode-failed', since: 1, step: 2, until: 10_000_000 + MIN },
    }
    const r = rig(stored)
    r.disk.failRead = true
    await r.health.sync()
    expect(r.disk.writes).toBe(0)
    expect(r.disk.blob).toEqual(stored)
  })
})

describe('decodeFailedCameraLine — what the log says will happen to a camera', () => {
  it('names the move only for a camera that moves', () => {
    expect(
      decodeFailedCameraLine({
        couldNotExclude: false,
        pinned: false,
        pinnedPolicy: 'leave-pinned',
      }),
    ).toContain('moving it')
    expect(
      decodeFailedCameraLine({
        couldNotExclude: false,
        pinned: true,
        pinnedPolicy: 'unpin-and-migrate',
      }),
    ).toContain('moving it')
  })

  it('a pinned camera under leave-pinned is said to stay, not to move', () => {
    const line = decodeFailedCameraLine({
      couldNotExclude: false,
      pinned: true,
      pinnedPolicy: 'leave-pinned',
    })
    expect(line).not.toContain('moving it')
    expect(line).toContain('pinned')
  })

  it('on the only runner nothing moves whatever the pin', () => {
    expect(
      decodeFailedCameraLine({
        couldNotExclude: true,
        pinned: false,
        pinnedPolicy: 'leave-pinned',
      }),
    ).toContain('no other runner')
  })
})
