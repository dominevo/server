/**
 * The cameras whose values a caller may read on a live stream (D1354).
 *
 * A value on a stream is what the caller is given today by another path: the events of the camera.
 * The answer here is that path's own judge ({@link scopedEventVisibility}), asked about each camera,
 * so a stream can never show what an event subscription would keep back.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { type MediaValuesReach, NO_MEDIA_VALUES, shareViewGrantOf } from '@dominevo/types'
import { scopedEventVisibility } from '../api/trpc/principal-visibility.js'
import type { Principal } from './credential-verifier.js'

/**
 * Who reads no values, whatever they may watch: the live view a notification opened, a phone's
 * device credential, and a share link. None of them is given a camera's events today.
 */
export function readsNoValues(principal: Principal): boolean {
  return (
    principal.liveViewTokenId !== undefined ||
    principal.deviceBinding !== undefined ||
    principal.liveViewOwner !== undefined ||
    shareViewGrantOf(principal.scopes) !== null
  )
}

/** @param live the cameras the caller may watch live: a value belongs to a picture they are given. */
export function mediaValuesOf(
  principal: Principal,
  live: ReadonlySet<number>,
  lookup: DeviceScopeLookup,
): MediaValuesReach {
  if (readsNoValues(principal)) return NO_MEDIA_VALUES
  const keep = scopedEventVisibility(
    {
      id: principal.subjectId,
      isAdmin: principal.isAdmin,
      interactive: principal.interactive,
      scopes: principal.scopes,
    },
    lookup,
  )
  if (keep === null) return { events: live }
  return {
    events: new Set([...live].filter((id) => keep({ source: { type: 'device', id } }))),
  }
}
