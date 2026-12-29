import {
  ADAPTIVE_CONFIG,
  ADAPTIVE_DELIVERY_CONFIG,
  ADAPTIVE_TICK_MS,
} from '../../../webrtc/adaptive-config.js'
import {
  AdaptiveController,
  type AdaptiveControllerOptions,
} from '../../../webrtc/adaptive-controller.js'
import { pickAdaptiveTier } from '../../../webrtc/adaptive-tier.js'
import {
  DeliveryMeter,
  deliveryMeterStart,
  deliveryWindowMs,
  SendHistory,
} from '../../../webrtc/delivery-meter.js'
import { isProbeFresh, type ProbeEvidence, probeFromHints } from '../../../webrtc/probe-evidence.js'
import { buildStallSample } from '../../../webrtc/stall-tracker.js'
import type { QualityStep } from '../../live-source.js'
import type { LinkTrace } from './link-trace.js'
import { CAMERA_KBPS, FRAME_MS, rankOf, type Served, shapeOf, TIERS } from './quality-camera.js'

const EPOCH = 1_700_000_000_000
const PACKET_BYTES = 1_200
/** What a router holds before it drops. */
const QUEUE_MS = 300
/** A tier change is a new offer: so long until the pictures of the new one leave. */
const REOFFER_MS = 500
/** The app downloads 1 MiB when the view is open. */
const PROBE_AT_MS = 500
const PROBE_BITS = 8 * 1024 * 1024
/** The receiver's estimate: over this delay the link is full... */
const FULL_AT_MS = 100
/** ...and otherwise it grows by so much a second, to so many times what arrives. */
const ESTIMATE_GROWS = 1.08
const ESTIMATE_AT_MOST = 1.5

interface Arrival {
  readonly at: number
  readonly bytes: number
  readonly lost: boolean
}

export interface WebrtcRun {
  readonly served: readonly Served[]
  /** When a picture lost a packet: it is broken, and what follows it until the next keyframe. */
  readonly brokenAt: readonly number[]
}

/**
 * The view over WebRTC on a link: the controller, the delivery meter and the probe are the real ones,
 * put together as `BrokerWebrtcServer` does. Packets, the router's queue and the receiver's estimate
 * are modelled.
 */
export function runWebrtc(trace: LinkTrace, ms: number): WebrtcRun {
  const served: Served[] = [{ at: 0, step: 'low' }]
  const arrivals: Arrival[] = []
  let step: QualityStep = 'low'
  let changes: readonly Served[] = []
  let freeAt = 0
  let frame = 0
  let sent = 0
  const brokenAt: number[] = []
  let estimate = 300
  let probe: ProbeEvidence | null = null
  let lossTotal = 0
  let sequence = 0
  let history = new SendHistory(ADAPTIVE_DELIVERY_CONFIG.historySpanMs)
  let meter = new DeliveryMeter(ADAPTIVE_DELIVERY_CONFIG, EPOCH)

  const change = (to: QualityStep, now: number): void => {
    changes = [{ at: now + REOFFER_MS, step: to }]
  }
  const build = (over: Partial<AdaptiveControllerOptions>): AdaptiveController =>
    new AdaptiveController({
      initialTier: 'low',
      config: ADAPTIVE_CONFIG,
      expectedTierKbps: (tier) => CAMERA_KBPS[tier],
      onSwitchTier: (tier) => change(tier, clock),
      onReduceMtu: () => {},
      onTranscodeDown: () => change('smallest', clock),
      ...over,
    })
  let clock = 0
  let controller = build({})

  const probeDone = trace.leavesAt(PROBE_AT_MS, PROBE_BITS * (1 + CAMERA_KBPS.low / 10_000))
  const sendPicture = (now: number): void => {
    const { gop, keyframeBytes, pictureBytes } = shapeOf(CAMERA_KBPS[step])
    const bytes = frame % gop === 0 ? keyframeBytes : pictureBytes
    frame += 1
    let broken = false
    for (let left = bytes; left > 0; left -= PACKET_BYTES) {
      const packet = Math.min(PACKET_BYTES, left)
      history.record(packet, EPOCH + now)
      sent += 1
      const lost = freeAt - now > QUEUE_MS
      broken ||= lost
      if (!lost) freeAt = trace.leavesAt(Math.max(freeAt, now), packet * 8)
      arrivals.push({ at: (lost ? now : freeAt) + trace.roundTripMs / 2, bytes: packet, lost })
    }
    if (broken) brokenAt.push(now)
  }

  const report = (now: number): void => {
    const span = ADAPTIVE_DELIVERY_CONFIG.clientSampleSpanMs
    const seen = arrivals.filter(({ at }) => at > now - span && at <= now)
    const got = seen.filter(({ lost }) => !lost)
    const incoming = (got.reduce((sum, { bytes }) => sum + bytes, 0) * 8) / span
    meter.observe(incoming, EPOCH + now)
    const isFull = freeAt - now > FULL_AT_MS || seen.length > got.length
    const grown = Math.min(estimate * ESTIMATE_GROWS ** (span / 1000), incoming * ESTIMATE_AT_MOST)
    estimate = isFull ? incoming * 0.85 : Math.max(estimate, grown, incoming)
    sequence += 1000
    if (seen.length > 0) lossTotal += Math.round((1 - got.length / seen.length) * 1000)
  }

  let sentBefore = 0
  const tick = (now: number): void => {
    report(now)
    const at = EPOCH + now
    const windowMs = deliveryWindowMs(shapeOf(1).gop * FRAME_MS, ADAPTIVE_DELIVERY_CONFIG)
    controller.onThroughput(
      buildStallSample({
        delivery: meter.evaluate(history, windowMs, at),
        recent: meter.evaluateNewest(history, at),
        clientReporting: meter.isReporting(at),
        serverSending: sent > sentBefore,
        adaptiveSessionsOnDevice: 1,
      }),
      at,
    )
    sentBefore = sent
    controller.onSendRate(history.bitsBetween(at - windowMs, at) / windowMs)
    controller.onCapacity({
      rembKbps: estimate,
      probeKbps: probe?.kbps ?? null,
      probeFresh: isProbeFresh(probe, at),
    })
    controller.onRtt(trace.roundTripMs, at)
    controller.onLoss({ packetsLost: lossTotal, highestSequence: sequence }, at)
    controller.tick(at)
  }

  /** A new offer has a new session: what the old controller learned travels with it. */
  const reoffered = (to: QualityStep, now: number): void => {
    step = to
    frame = 0
    served.push({ at: now, step })
    const { failureCounts, successfulUpgradeCount, tryClimbCarry, currentTier } = controller
    history = new SendHistory(ADAPTIVE_DELIVERY_CONFIG.historySpanMs)
    const from = deliveryMeterStart(EPOCH + now, true, ADAPTIVE_CONFIG.waitAfterChangeMs)
    meter = new DeliveryMeter(ADAPTIVE_DELIVERY_CONFIG, from)
    // The bottom step has no step under it, and its session is a plain one of the lowest quality.
    controller = build({
      initialTier: currentTier,
      priorFailures: failureCounts,
      priorUpgradeCount: successfulUpgradeCount,
      tryClimb: tryClimbCarry,
    })
  }

  for (clock = 0; clock < ms; clock += 20) {
    const [next] = changes
    if (next !== undefined && clock >= next.at) {
      const { step: to } = next
      changes = []
      reoffered(to, clock)
    }
    if (clock % FRAME_MS === 0) sendPicture(clock)
    if (probe === null && clock >= probeDone) {
      const downlinkMbps = PROBE_BITS / 1000 / (probeDone - PROBE_AT_MS)
      probe = probeFromHints(downlinkMbps, EPOCH + clock)
      const { tier } = pickAdaptiveTier({ available: TIERS, downlinkMbps })
      if (rankOf(tier) < rankOf(controller.currentTier)) {
        controller.settleOn(tier, EPOCH + clock)
        change(tier, clock)
      }
    }
    if (clock > 0 && clock % ADAPTIVE_TICK_MS === 0) tick(clock)
  }
  return { served, brokenAt }
}
