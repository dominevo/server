/** The facts the debug tools show of an occupancy change (planning#1627), from the edge to the rows. */
import type { CameraOccupancySnapshot } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { NcTrackAtInstant } from '../notification-image.js'
import {
  occupancyBoxesAt,
  occupancyDebugRows,
  occupancyDebugText,
  occupancyDrawnBoxes,
} from '../occupancy-debug.js'
import { type OccupancyEdge, OccupancyWatcher } from '../occupancy-watcher.js'
import type { NcOutboxOccupancySubject } from '../outbox.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const it_ = shippedNcTextCatalog('it')
const T0 = 1_800_000_000_000

interface Scene {
  readonly live?: readonly string[]
  readonly parked?: readonly string[]
}

const scene = ({ live = [], parked = [] }: Scene): CameraOccupancySnapshot => {
  const totalObjects = live.length + parked.length
  const count = { totalObjects, byClass: { vehicle: totalObjects } }
  return {
    ts: T0,
    frameWidth: 1000,
    frameHeight: 500,
    zones: [
      {
        zoneId: 'z1',
        zoneName: 'Posto auto',
        trackIds: [...live, ...parked.map((id) => `stationary:${id}`)],
        ...count,
      },
    ],
    frame: count,
    unzoned: { totalObjects: 0, byClass: {} },
    stationaryObjects: parked.map((id) => ({
      id,
      className: 'vehicle',
      bbox: { x: 100, y: 100, w: 200, h: 100 },
      frameWidth: 1000,
      frameHeight: 500,
      firstSeenAt: T0,
      becameStationaryAt: T0,
      lastConfirmedAt: T0,
    })),
  }
}

function edgeOf(threshold: number, ...scenes: readonly Scene[]): OccupancyEdge | undefined {
  const watcher = new OccupancyWatcher()
  watcher.setWatchedKeys([{ zoneId: 'z1', className: 'vehicle', threshold, sustainSeconds: 0 }])
  return scenes.flatMap((s, n) => watcher.observe(7, scene(s), T0 + n * 1_000)).at(-1)
}

const PARKED_BOX = { x: 0.1, y: 0.2, w: 0.2, h: 0.2 }
const parked = (id: string) => ({
  trackId: `stationary:${id}`,
  className: 'vehicle',
  bbox: PARKED_BOX,
})

describe('what an edge remembers of its count', () => {
  it('who was counted and who came, a parked one with the box it was counted with', () => {
    expect(edgeOf(2, { parked: ['a'] }, { parked: ['a'], live: ['t1'] })?.witness).toEqual({
      confirmSeconds: 0,
      members: [{ trackId: 't1' }, parked('a')],
      changed: [{ trackId: 't1' }],
    })
  })

  it('who left, with the box it had before', () => {
    expect(edgeOf(2, { parked: ['a', 'b'] }, { parked: ['a'] })?.witness).toEqual({
      confirmSeconds: 0,
      members: [parked('a')],
      changed: [parked('b')],
    })
  })
})

const TAKEN: NcOutboxOccupancySubject = {
  zone: 'Posto auto',
  className: 'vehicle',
  count: 2,
  capacity: 2,
  occupied: true,
  previousCount: 1,
  debug: {
    zoneId: 'z1',
    op: 'became-occupied',
    confirmSeconds: 15,
    members: [{ trackId: 't1' }, parked('a'), { trackId: 'p1' }],
    changed: [{ trackId: 't1' }, { trackId: 'p1' }],
  },
}
const track = (trackId: string, className: string, confidence: number): NcTrackAtInstant => ({
  trackId,
  className,
  confidence,
  modelId: 'detector-m',
  bbox: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
})
const TRACKS = [track('t1', 'vehicle', 0.823), track('p1', 'person', 0.7), track('x', 'vehicle', 1)]

describe('the boxes', () => {
  it('are the objects of the class in the scope, and of them the one that came', () => {
    const boxes = occupancyBoxesAt(TAKEN, TRACKS)
    expect(boxes?.counted.map((b) => b.trackId)).toEqual(['t1', 'stationary:a'])
    expect(boxes?.changed.map((b) => b.trackId)).toEqual(['t1'])
    expect(occupancyDrawnBoxes(boxes!).map((b) => b.trackId)).toEqual(['t1', 'stationary:a'])
  })

  it('name nobody as the change when more came than the count grew by', () => {
    const debug = { ...TAKEN.debug!, changed: [{ trackId: 't1' }, parked('a')] }
    expect(occupancyBoxesAt({ ...TAKEN, debug }, TRACKS)?.changed).toEqual([])
  })

  it('are none for a change that kept no members', () => {
    const { debug: _debug, ...old } = TAKEN
    expect(occupancyBoxesAt(old, TRACKS)).toBeUndefined()
    expect(occupancyDebugRows(it_, { occupancy: old, checks: [] })).toEqual([])
  })
})

describe('the rows', () => {
  const boxes = occupancyBoxesAt(TAKEN, TRACKS)!

  it('say the count, what was asked of it, who was counted and what the model answered', () => {
    const rows = occupancyDebugRows(it_, {
      occupancy: TAKEN,
      boxes,
      checks: [
        { question: 'Ci sono due auto?', model: 'vision-x', agreed: false, seen: 1, reason: 'Una' },
      ],
    })
    expect(occupancyDebugText(it_, rows).split('\n')).toEqual([
      'Dati di debug',
      'Zona: Posto auto',
      'Conteggio: 1 → 2',
      'Soglia: ≥ 2',
      'Attesa di conferma: 15 s',
      'Contati: veicolo 82%, veicolo',
      'Cambiato: veicolo 82%',
      'Rilevatore: detector-m',
      'Verifica AI, domanda: Ci sono due auto?',
      'Verifica AI, risposta: No, ne vede 1',
      'Verifica AI, motivo: Una',
      'Verifica AI, modello: vision-x',
    ])
  })

  it('say what is not known, and never a number for it', () => {
    const rows = occupancyDebugRows(it_, { occupancy: TAKEN, checks: [{ reason: 'timeout' }] })
    const text = occupancyDebugText(it_, rows)
    expect(text).toContain('Contati: non noto')
    expect(text).toContain('Cambiato: non noto')
    expect(text).toContain('Rilevatore: non noto')
    expect(text).toContain('Verifica AI, risposta: nessuna risposta')
    expect(text).toContain('Verifica AI, motivo: timeout')
  })

  it('count the objects that had no box at that instant', () => {
    const rows = occupancyDebugRows(it_, {
      occupancy: TAKEN,
      boxes: occupancyBoxesAt(TAKEN, [])!,
      checks: [],
    })
    expect(rows).toContainEqual({ name: 'Contati', value: 'veicolo, 1 senza riquadro' })
  })

  it.each([
    ['became-free', '< 2'],
    ['<=', '≤ 2'],
    ['>=', '≥ 2'],
  ] as const)('the threshold of a %s rule reads %s', (op, value) => {
    const occupancy = { ...TAKEN, debug: { ...TAKEN.debug!, op } }
    expect(occupancyDebugRows(it_, { occupancy, checks: [] })).toContainEqual({
      name: 'Soglia',
      value,
    })
  })
})
