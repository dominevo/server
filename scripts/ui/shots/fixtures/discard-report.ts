/**
 * The discarded-tracks view of the Detection page: `/detection?view=discarded` (report),
 * `&label=101` (labelling queue) and `&camera=101` (proposed bar). Invented cameras; the
 * pictures are drawn shapes.
 */
import { defineFixtures } from './_define'
import { H, NOW } from './_time'

const camera = (id: number, name: string) => ({
  id,
  name,
  stableId: `cam-${id}`,
  addonId: 'provider-rtsp',
  type: 'camera',
  isCamera: true,
  online: true,
  features: [],
  parentDeviceId: null,
  config: {},
})

const CAMERAS = [
  camera(101, 'North yard'),
  camera(102, 'Side path'),
  camera(103, 'Main door'),
  camera(104, 'Roof deck'),
  camera(105, 'Back gate'),
]

function row(
  deviceId: number,
  counts: readonly [number, number, number, number],
  bar: number | null,
  proposal: Record<string, unknown>,
  distribution: readonly Record<string, number>[] = [],
) {
  const [discarded, labelled, wasReal, correctDiscard] = counts
  return {
    deviceId,
    discarded,
    labelled,
    wasReal,
    correctDiscard,
    bar,
    gateEnabled: bar === null ? null : true,
    proposal,
    distribution,
  }
}

const REPORT = [
  row(
    101,
    [300, 34, 11, 23],
    0.4,
    { kind: 'lower', bar: 0.35, realRecovered: 9, realTotal: 11, wrongAdmitted: 2, wrongTotal: 23 },
    [
      { from: 0.25, wasReal: 1, correctDiscard: 12 },
      { from: 0.3, wasReal: 1, correctDiscard: 9 },
      { from: 0.35, wasReal: 9, correctDiscard: 2 },
    ],
  ),
  row(102, [250, 26, 1, 25], 0.4, { kind: 'keep', reason: 'too-few-real' }),
  row(103, [300, 6, 2, 4], 0.4, { kind: 'needs-labels', missing: 14 }),
  row(104, [127, 0, 0, 0], 0.5, { kind: 'needs-labels', missing: 20 }),
  row(105, [41, 3, 1, 2], null, { kind: 'cannot-measure' }),
]

/** A drawn 16:9 crop: sky, ground and a shape where the box says the subject is. */
const picture = (x: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#2a3140"/><rect y="120" width="320" height="60" fill="#1b202b"/><ellipse cx="${x}" cy="100" rx="14" ry="38" fill="#4a5468"/></svg>`,
  )}`

function queued(
  trackId: string,
  className: string,
  offsetMs: number,
  score: number,
  left: number,
  label?: string,
) {
  return {
    trackId,
    deviceId: 101,
    className,
    state: 'left',
    active: false,
    firstSeen: NOW - offsetMs - 5_000,
    lastSeen: NOW - offsetMs,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    discard: {
      reason: 'scored-below-threshold',
      bestScore: score,
      appliedMinConfidence: 0.4,
      decidedAt: NOW - offsetMs,
      notified: false,
      collapsedCount: 1,
      cell: '3:4',
      pictureBox: { x: left, y: 0.3, w: 0.12, h: 0.48 },
      ...(label ? { label } : {}),
    },
  }
}

const QUEUE = [
  queued('q-1', 'person', H, 0.38, 0.44, 'was-real'),
  queued('q-2', 'person', 2 * H, 0.36, 0.14, 'correct-discard'),
  queued('q-3', 'animal', 20 * H, 0.37, 0.62),
  queued('q-4', 'person', 22 * H, 0.31, 0.74),
]

const X_OF: Record<string, number> = { 'q-1': 160, 'q-2': 64, 'q-3': 218 }

export default defineFixtures({
  area: 'discard-report',
  description: 'Discarded tracks: report, labelling queue and proposed bar (invented cameras)',
  handlers: {
    'deviceManager.listAll': CAMERAS,
    'pipelineAnalytics.getDiscardReport': REPORT,
    'pipelineAnalytics.listDiscardLabelQueue': QUEUE,
    // The last card's picture is gone: it can still be labelled.
    'pipelineAnalytics.listDiscardedTrackMedia': (input: { trackId: string }) => {
      const x = X_OF[input.trackId]
      return x === undefined
        ? []
        : [{ mediaId: x, kind: 'keyFrame', sizeBytes: 900, timestamp: NOW, url: picture(x) }]
    },
  },
})
