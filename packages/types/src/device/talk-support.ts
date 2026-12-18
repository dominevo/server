/**
 * Whether a camera can be talked to — the ONE rule.
 *
 * Talk-back needs the camera to be bound to the `intercom` capability (D13): the watch talk
 * plane refuses `talk-unsupported` without it, and every surface that draws a microphone
 * (the watch live answer, the NCE live grant, the device tile) asks THIS function with the
 * capability names of the camera's bindings, so a mic is never offered that talk would refuse.
 * A device feature flag is not a second authority: it is not what the talk plane reads.
 */
export const INTERCOM_CAP = 'intercom'

export function hasIntercomBinding(capNames: readonly string[]): boolean {
  return capNames.includes(INTERCOM_CAP)
}
