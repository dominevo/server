/**
 * The mosaic of a linked set, composed when a recipient first needs it (D1321).
 *
 * A set's cameras are photographed at the trigger; whether anybody is shown ONE picture of them all
 * is known only when the notification is sent, per recipient. So the composition is a read of the
 * set, not a part of the capture: nobody reads it, nothing is composed.
 */
import type { IScopedLogger, MediaFileBytes } from '@dominevo/types'
import { stillShelfMedia } from './still-shelf.js'
import { renderMosaic } from './summary/mosaic-renderer.js'

/** One camera's landed photograph. */
export interface NcLinkedTile {
  readonly cameraId: number
  readonly media: readonly MediaFileBytes[]
}

function jpegOf(tile: NcLinkedTile): Buffer | null {
  const base64 = tile.media[0]?.base64
  return base64 === undefined ? null : Buffer.from(base64, 'base64')
}

/** The tiles in the order the picture shows them: `first` leads, the others keep theirs. */
export function tilesFrom(
  tiles: readonly NcLinkedTile[],
  first: number | undefined,
): readonly NcLinkedTile[] {
  const lead = first === undefined ? undefined : tiles.find((tile) => tile.cameraId === first)
  return lead === undefined ? tiles : [lead, ...tiles.filter((tile) => tile !== lead)]
}

/**
 * One picture of every landed camera. None landed: nothing. One: its plain still, a mosaic of one
 * is a picture with a border. A composition that fails ships the first camera's still and says so.
 */
export async function composeLinkedMosaic(input: {
  readonly sensorId: number
  readonly tiles: readonly NcLinkedTile[]
  readonly atMs: number
  readonly logger: IScopedLogger
}): Promise<readonly MediaFileBytes[]> {
  const { sensorId, tiles, atMs, logger } = input
  const [first] = tiles
  if (first === undefined) return []
  if (tiles.length === 1) return first.media
  const offered = tiles.flatMap((tile) => {
    const jpeg = jpegOf(tile)
    return jpeg === null ? [] : [{ jpeg, deviceId: tile.cameraId, sourceId: String(tile.cameraId) }]
  })
  try {
    const { jpeg, droppedTiles } = await renderMosaic({ purpose: 'sensor', tiles: offered }, logger)
    logger.info('sensor mosaic composed for a recipient that takes one picture', {
      tags: { deviceId: sensorId },
      meta: { cameras: offered.length - droppedTiles, undrawable: droppedTiles },
    })
    return stillShelfMedia(jpeg, atMs)
  } catch (err: unknown) {
    // Every tile already passed the decode probe, so a failure is the COMPOSITION's, not the
    // bytes': the first camera's own still, rather than nothing.
    logger.warn('sensor mosaic could not be composed — shipping the first camera', {
      tags: { deviceId: sensorId },
      meta: { error: String(err), offered: tiles.length, shipped: first.cameraId },
    })
    return first.media
  }
}
