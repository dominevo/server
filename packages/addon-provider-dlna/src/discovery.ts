import {
  DeviceType,
  type DiscoveryCandidate,
  type DiscoveryHit,
  type DiscoveryMode,
  errMsg,
  type IScopedLogger,
  normaliseIdentifiers,
} from '@dominevo/types'
import type { DlnaDeviceConfig } from './config.js'
import { listsVideo, readSink, takesNoVideo } from './formats.js'
import { RENDERER_IDENTITY_ORIGIN, rendererIdentity } from './identity.js'
import { descriptionUrl } from './upnp/address.js'
import { describeRenderers, type RendererDescription } from './upnp/description.js'
import { RendererClient } from './upnp/renderer-client.js'

/**
 * A renderer announces the version it is, and one that follows the standard loosely answers a search
 * for that version only, so each version in use is asked for by name.
 */
const RENDERER_VERSIONS = [1, 2, 3] as const

export function dlnaDiscoveryModes(): readonly DiscoveryMode[] {
  return RENDERER_VERSIONS.map((version) => ({
    kind: 'ssdp',
    searchTarget: `urn:schemas-upnp-org:device:MediaRenderer:${version}`,
  }))
}

/** Descriptions read at a time: a slow renderer holds one place, not the others. */
const DESCRIBE_CONCURRENCY = 6
/** More addresses than this in one batch is noise, or somebody flooding the network. */
const MAX_SIGHTINGS = 64

export interface DescribeTiming {
  /** For one document or answer of one renderer. */
  readonly requestMs: number
  /** For the whole batch; what is not read by then waits for the next sighting. */
  readonly batchMs: number
}

export const DESCRIBE_TIMING: DescribeTiming = { requestMs: 4_000, batchMs: 25_000 }

type DiscoveryLog = Pick<IScopedLogger, 'debug' | 'info' | 'warn'>

/** Where a renderer said its description is. */
export interface Sighting {
  readonly host: string
  readonly location: URL
}

/**
 * The distinct description addresses among the hits. A search answer and an announcement carry the
 * same header, so the same renderer heard both ways is one sighting.
 */
export function sightingsOf(
  hits: readonly DiscoveryHit[],
  logger: DiscoveryLog,
): readonly Sighting[] {
  const byLocation = new Map<string, Sighting>()
  for (const hit of hits) {
    const announced = hit.http?.headers['location'] ?? ''
    const location = descriptionUrl(announced, hit.host)
    if (location === null) {
      logger.info('dlna sighting dropped: no description address on the host that answered', {
        meta: { host: hit.host, announced: announced !== '' },
      })
      continue
    }
    byLocation.set(location.href, { host: hit.host, location })
  }
  const all = [...byLocation.values()]
  if (all.length > MAX_SIGHTINGS)
    logger.warn('dlna sightings dropped: too many in one batch', {
      meta: { dropped: all.length - MAX_SIGHTINGS },
    })
  return all.slice(0, MAX_SIGHTINGS)
}

export interface SeenRenderer {
  readonly candidate: DiscoveryCandidate
  readonly config: DlnaDeviceConfig
}

/**
 * Speakers and photo frames are renderers too. `null` when the renderer did not say what it takes, or
 * said it takes anything.
 */
async function rendersVideo(
  renderer: RendererDescription,
  sighting: Sighting,
  timing: DescribeTiming,
  logger: DiscoveryLog,
): Promise<boolean | null> {
  const meta = { host: sighting.host, name: renderer.name }
  try {
    const sink = readSink((await RendererClient.sinkProtocolsOf(renderer, timing.requestMs)) ?? '')
    if (listsVideo(sink)) return true
    if (!takesNoVideo(sink)) return null
    logger.info('dlna renderer dropped: it takes no video', { meta })
    return false
  } catch (err) {
    logger.info('dlna renderer kept without knowing what it takes', {
      meta: { ...meta, error: errMsg(err) },
    })
    return null
  }
}

function seenRenderer(
  renderer: RendererDescription,
  sighting: Sighting,
  playsVideo: boolean | null,
): SeenRenderer {
  const config: DlnaDeviceConfig = {
    udn: renderer.udn,
    host: sighting.host,
    location: sighting.location.href,
    model: renderer.model,
  }
  return {
    config,
    candidate: {
      stableId: stableIdOf(renderer.udn),
      type: DeviceType.MediaPlayer,
      suggestedName: renderer.name,
      prefilledConfig: config,
      ...(renderer.model === null ? {} : { model: renderer.model }),
      ...(playsVideo === null ? {} : { playsVideo }),
      identifiers: normaliseIdentifiers(rendererIdentity(config), {
        originByKey: RENDERER_IDENTITY_ORIGIN,
      }).identifiers,
    },
  }
}

export function stableIdOf(udn: string): string {
  return `dlna:${udn}`
}

async function readSighting(
  sighting: Sighting,
  isKnown: (udn: string) => boolean,
  timing: DescribeTiming,
  logger: DiscoveryLog,
): Promise<readonly SeenRenderer[]> {
  let renderers: readonly RendererDescription[]
  try {
    renderers = await describeRenderers(sighting.location, timing.requestMs)
  } catch (err) {
    logger.info('dlna sighting dropped: its description could not be read', {
      meta: { host: sighting.host, error: errMsg(err) },
    })
    return []
  }
  if (renderers.length === 0)
    logger.info('dlna sighting dropped: no usable media renderer in its description', {
      meta: { host: sighting.host },
    })
  const seen: SeenRenderer[] = []
  for (const renderer of renderers) {
    // One the operator adopted already proved itself: only its address is of interest.
    const playsVideo = isKnown(renderer.udn)
      ? null
      : await rendersVideo(renderer, sighting, timing, logger)
    if (playsVideo !== false) seen.push(seenRenderer(renderer, sighting, playsVideo))
  }
  return seen
}

/**
 * Who the sightings are. An announcement carries only an address, so each description is read, a few
 * at a time; one that does not answer is dropped and comes back with its next sighting. A renderer
 * seen at two addresses is listed once per address.
 */
export async function readSightings(
  sightings: readonly Sighting[],
  isKnown: (udn: string) => boolean,
  logger: DiscoveryLog,
  timing: DescribeTiming = DESCRIBE_TIMING,
): Promise<readonly SeenRenderer[]> {
  const found = new Map<number, readonly SeenRenderer[]>()
  let next = 0
  let closed = false
  const worker = async (): Promise<void> => {
    while (!closed) {
      const index = next++
      const sighting = sightings[index]
      if (sighting === undefined) return
      const seen = await readSighting(sighting, isKnown, timing, logger)
      if (!closed) found.set(index, seen)
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timing.batchMs)
  })
  const workers = Array.from({ length: Math.min(DESCRIBE_CONCURRENCY, sightings.length) }, worker)
  await Promise.race([Promise.all(workers), deadline])
  clearTimeout(timer)
  closed = true
  if (found.size < sightings.length)
    logger.warn('dlna sightings left for the next time: the batch took too long', {
      meta: { read: found.size, sightings: sightings.length },
    })
  return [...found.entries()].sort(([a], [b]) => a - b).flatMap(([, seen]) => seen)
}
