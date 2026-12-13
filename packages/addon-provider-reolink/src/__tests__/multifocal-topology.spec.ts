import { describe, expect, it } from 'vitest'
import type { DualLensChannelAnalysis } from '@apocaliss92/nodelink-js'
import { createRecordingLogger } from './clip-test-logger.js'
import {
  planMultifocal,
  readMultifocalPlan,
  snapshotLensOptions,
  videoStreamOptionsRequest,
} from '../multifocal-topology.js'

const NO_CAPS = {
  hasPan: false,
  hasTilt: false,
  hasZoom: false,
  hasMotion: false,
  hasIntercom: false,
  hasPresets: false,
  availableStreams: { rtsp: true, rtmp: true, native: true },
} as const

/** Shape the library returns for a standalone TrackMix (synthetic, not captured). */
const trackmixStandalone: DualLensChannelAnalysis = {
  isDualLens: true,
  dualLensType: 'single_motion',
  model: 'Reolink TrackMix PoE',
  streamChannelCount: 2,
  logicalChannelCount: 1,
  channels: [
    {
      ...NO_CAPS,
      channel: 0,
      hasPan: true,
      hasTilt: true,
      hasMotion: true,
      hasIntercom: true,
      hasPresets: true,
      lensType: 'wide',
      variantType: 'default',
    },
    {
      ...NO_CAPS,
      channel: 1,
      hasPan: true,
      hasTilt: true,
      hasZoom: true,
      lensType: 'telephoto',
      variantType: 'telephoto',
    },
  ],
  capabilityChannels: {
    pan: [0, 1],
    tilt: [0, 1],
    zoom: [1],
    motion: [0],
    intercom: [0],
    presets: [0],
  },
}

/** The same camera behind a hub: both lenses live on ONE channel, told apart by variant. */
const trackmixOnHub: DualLensChannelAnalysis = {
  ...trackmixStandalone,
  streamChannelCount: 1,
  channels: [
    { ...trackmixStandalone.channels[0]!, channel: 3 },
    { ...trackmixStandalone.channels[1]!, channel: 3 },
  ],
  capabilityChannels: {
    pan: [3],
    tilt: [3],
    zoom: [3],
    motion: [3],
    intercom: [3],
    presets: [3],
  },
}

/** A Duo: ONE stitched channel, a single entry. */
const duoSingleChannel: DualLensChannelAnalysis = {
  isDualLens: true,
  dualLensType: 'dual_motion',
  model: 'Reolink Duo 3 PoE',
  streamChannelCount: 1,
  logicalChannelCount: 1,
  channels: [{ ...NO_CAPS, channel: 0, hasMotion: true, lensType: 'wide', variantType: 'default' }],
  capabilityChannels: { pan: [], tilt: [], zoom: [], motion: [0], intercom: [], presets: [] },
}

const notDual: DualLensChannelAnalysis = {
  isDualLens: false,
  channels: [],
  capabilityChannels: { pan: [], tilt: [], zoom: [], motion: [], intercom: [], presets: [] },
}

describe('planMultifocal', () => {
  it('a one-channel dual-lens camera (Duo) is NOT multifocal', () => {
    expect(planMultifocal(duoSingleChannel)).toBeNull()
  })

  it('a camera that is not dual lens is NOT multifocal', () => {
    expect(planMultifocal(notDual)).toBeNull()
  })

  it('a library lens count below two wins over a two-entry analysis', () => {
    expect(planMultifocal(trackmixStandalone, 1)).toBeNull()
  })

  it('a standalone TrackMix is wide on channel 0 and tele on channel 1, each on its own channel', () => {
    const plan = planMultifocal(trackmixStandalone, 2)
    expect(plan).not.toBeNull()
    expect(plan?.sharedChannel).toBe(false)
    expect(plan?.lenses.map((l) => [l.key, l.channel, l.variant])).toEqual([
      ['wide', 0, 'default'],
      ['tele', 1, 'telephoto'],
    ])
  })

  it('motion, presets and intercom go to wide; zoom to tele; pan/tilt to every lens that has it', () => {
    const plan = planMultifocal(trackmixStandalone)
    const wide = plan?.lenses[0]
    const tele = plan?.lenses[1]
    expect(wide).toMatchObject({
      motion: true,
      presets: true,
      intercom: true,
      zoom: false,
      ptz: true,
    })
    expect(tele).toMatchObject({
      motion: false,
      presets: false,
      intercom: false,
      zoom: true,
      ptz: true,
    })
    expect(plan?.motionLens).toBe('wide')
  })

  it('behind a hub both lenses share one channel; the owner of each function is unique', () => {
    const plan = planMultifocal(trackmixOnHub)
    expect(plan?.sharedChannel).toBe(true)
    expect(plan?.lenses.map((l) => [l.key, l.channel, l.variant])).toEqual([
      ['wide', 3, 'default'],
      ['tele', 3, 'telephoto'],
    ])
    expect(plan?.lenses.filter((l) => l.motion).map((l) => l.key)).toEqual(['wide'])
    expect(plan?.lenses.filter((l) => l.presets).map((l) => l.key)).toEqual(['wide'])
    expect(plan?.lenses.filter((l) => l.zoom).map((l) => l.key)).toEqual(['tele'])
  })

  it('orders wide before tele whatever order the library lists them in', () => {
    const swapped: DualLensChannelAnalysis = {
      ...trackmixStandalone,
      channels: [trackmixStandalone.channels[1]!, trackmixStandalone.channels[0]!],
    }
    expect(planMultifocal(swapped)?.lenses.map((l) => l.key)).toEqual(['wide', 'tele'])
  })

  it('an entry with no lens type is not a lens', () => {
    const odd: DualLensChannelAnalysis = {
      ...trackmixStandalone,
      channels: [trackmixStandalone.channels[0]!, { ...NO_CAPS, channel: 2 }],
    }
    expect(planMultifocal(odd)).toBeNull()
  })
})

describe('readMultifocalPlan', () => {
  const logger = createRecordingLogger()

  it('lensCount 1 answers null without asking the camera', async () => {
    let calls = 0
    const api = {
      getDualLensChannelInfo: async () => {
        calls += 1
        return trackmixStandalone
      },
    }
    expect(await readMultifocalPlan(api, 1, logger, 'h')).toBeNull()
    expect(calls).toBe(0)
  })

  it('a failed analysis is a plain camera, never a guess', async () => {
    const api = {
      getDualLensChannelInfo: async (): Promise<DualLensChannelAnalysis> => {
        throw new Error('boom')
      },
    }
    expect(await readMultifocalPlan(api, 2, logger, 'h')).toBeNull()
  })

  it('two readable lenses make a plan', async () => {
    const api = { getDualLensChannelInfo: async () => trackmixStandalone }
    expect((await readMultifocalPlan(api, 2, logger, 'h'))?.lenses).toHaveLength(2)
  })
})

describe('lens addressing on the wire', () => {
  const tele = { key: 'tele', channel: 1, variant: 'telephoto' } as const
  const wide = { key: 'wide', channel: 0, variant: 'default' } as const

  it('no lens, no hub: the library default (unchanged)', () => {
    expect(videoStreamOptionsRequest({ lens: null, hubChannel: null })).toBeUndefined()
  })

  it('no lens, hub child: its channel behind the NVR (unchanged)', () => {
    expect(videoStreamOptionsRequest({ lens: null, hubChannel: 3 })).toEqual({
      channel: 3,
      onNvr: true,
    })
  })

  it('standalone tele reads channel 1 with the telephoto variant, not behind an NVR', () => {
    expect(videoStreamOptionsRequest({ lens: tele, hubChannel: null })).toEqual({
      channel: 1,
      onNvr: false,
      lens: 'telephoto',
    })
  })

  it('hub tele reads the hub channel with the telephoto variant, behind the NVR', () => {
    expect(
      videoStreamOptionsRequest({
        lens: { key: 'tele', channel: 3, variant: 'telephoto' },
        hubChannel: 3,
      }),
    ).toEqual({ channel: 3, onNvr: true, lens: 'telephoto' })
  })

  it('the wide lens asks for the default variant on its channel', () => {
    expect(videoStreamOptionsRequest({ lens: wide, hubChannel: null })).toEqual({
      channel: 0,
      onNvr: false,
      lens: 'default',
    })
  })

  it('a snapshot of no lens adds nothing; a tele snapshot names the variant', () => {
    expect(snapshotLensOptions(null, false)).toEqual({})
    expect(snapshotLensOptions(tele, false)).toEqual({ variant: 'telephoto' })
    expect(snapshotLensOptions(tele, true)).toEqual({ variant: 'telephoto', onNvr: true })
  })
})
