/**
 * The opener of a test of the live protocol (planning#1792), in front of the one of the plane. Whatever
 * the test's page asks, on the hub's side a test never wakes a camera that sleeps, and it takes the
 * pictures in the codec the camera has: nothing is converted for a receiver that decodes nothing.
 */
import type { LiveOpener, LiveOpenRequest } from '../media-session/index.js'

/** A look, as a grid takes one: a sleeping battery camera answers `battery-asleep` and stays asleep. */
const asGlance = (request: LiveOpenRequest): LiveOpenRequest => ({
  ...request,
  start: { ...request.start, intent: 'glance' },
})

/** Codecs the opener may name before it has a stream that is taken as it is. */
const CODECS_ASKED_AT_MOST = 2

export function testOpener(inner: LiveOpener): LiveOpener {
  const { openSoundOnly } = inner
  return {
    open: async (request, onWait, signal) => {
      let asked = asGlance(request)
      for (let round = 0; ; round += 1) {
        const opening = await inner.open(asked, onWait, signal)
        if (opening.ok || round >= CODECS_ASKED_AT_MOST) return opening
        const { reason, codec } = opening.refusal
        if (reason !== 'codec-unasked' || codec === undefined) return opening
        const { yes, no } = asked.accept
        asked = { ...asked, accept: { yes: [...yes, codec], no } }
      }
    },
    ...(openSoundOnly === undefined
      ? {}
      : {
          openSoundOnly: (request, onWait, signal) =>
            openSoundOnly.call(inner, asGlance(request), onWait, signal),
        }),
  }
}
