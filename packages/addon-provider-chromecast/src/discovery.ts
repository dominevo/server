import {
  DeviceType,
  type DiscoveryCandidate,
  type DiscoveryHit,
  type DiscoveryMode,
  type IScopedLogger,
} from '@dominevo/types'

/** The mDNS service a cast receiver announces. */
export const CAST_MDNS_SERVICE = '_googlecast._tcp'

/** The model string a speaker group announces; a group is not a receiver of its own. */
const GROUP_MODEL = 'Google Cast Group'

/** The bit of the announced capabilities (`ca`) a receiver with a screen sets. */
const VIDEO_OUT = 1

/** Whether it has a screen, as it announces it; `null` when it does not say. */
function playsVideo(capabilities: string | undefined): boolean | null {
  const text = (capabilities ?? '').trim()
  return /^\d{1,15}$/.test(text) ? (Number(text) & VIDEO_OUT) !== 0 : null
}

/** How the scan engine finds a receiver: one mDNS browse for the cast service. */
export function castDiscoveryModes(): readonly DiscoveryMode[] {
  return [{ kind: 'mdns', serviceType: CAST_MDNS_SERVICE }]
}

/**
 * Candidates for the receivers among the engine's mDNS hits. A hit with no `id` TXT record, and a
 * speaker group, are dropped and logged. The same id seen at two hosts is one candidate, at the
 * host of the last (newest) hit.
 */
export function classifyCastHits(
  hits: readonly DiscoveryHit[],
  logger?: Pick<IScopedLogger, 'debug' | 'info'>,
): DiscoveryCandidate[] {
  const byId = new Map<string, DiscoveryCandidate>()
  for (const hit of hits) {
    const mdns = hit.mdns
    if (mdns === undefined) {
      logger?.debug('cast hit dropped: not an mDNS answer', {
        meta: { host: hit.host, port: hit.port, modeIndex: hit.modeIndex },
      })
      continue
    }
    const id = (mdns.txt['id'] ?? '').trim()
    if (id.length === 0) {
      logger?.debug('cast hit dropped: no id in the announcement', {
        meta: { instance: mdns.instance, host: hit.host },
      })
      continue
    }
    const model = (mdns.txt['md'] ?? '').trim()
    if (model === GROUP_MODEL) {
      logger?.info('cast hit dropped: a speaker group is not a receiver', {
        meta: { instance: mdns.instance, castId: id },
      })
      continue
    }
    const port = mdns.port > 0 ? mdns.port : hit.port
    const name = (mdns.txt['fn'] ?? '').trim()
    const video = playsVideo(mdns.txt['ca'])
    // Re-insert so the map order follows the newest sighting.
    byId.delete(id)
    byId.set(id, {
      stableId: `cast:${id}`,
      type: DeviceType.MediaPlayer,
      suggestedName: name.length > 0 ? name : (mdns.instance.split('._')[0] ?? mdns.instance),
      prefilledConfig: {
        castId: id,
        host: hit.host,
        port,
        model: model.length > 0 ? model : null,
      },
      ...(model.length > 0 ? { model } : {}),
      ...(video === null ? {} : { playsVideo: video }),
    })
  }
  return [...byId.values()]
}
