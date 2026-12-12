/**
 * A media player exported as a TV (planning#398). What Alexa is told depends on
 * what the player can DO (its features) and what it REPORTS (its slice):
 *
 *   power      → `Alexa.PowerController`        (feature `media-player-power`)
 *   volume ±N  → `Alexa.StepSpeaker`            (feature `media-player-volume-step`)
 *   mute       → `Alexa.Speaker` (`muted` only) when the player has the mute feature AND a
 *                real readback (`muteReadback`); otherwise `Alexa.StepSpeaker` `SetMute`
 *                (an IR remote: momentary key, nothing to read back)
 *   channel ±N → `Alexa.ChannelController`      (feature `media-player-channel-step`)
 *   channel N  → `Alexa.ChannelController`      (a declared `digits` source: by number or name)
 *   transport  → `Alexa.PlaybackController`     (stop / next / previous by feature; play and
 *                                                pause only when the player REPORTS its state,
 *                                                since an assumed one cannot tell)
 *   apps       → `Alexa.Launcher`               (the operator's own `sequence` sources Amazon has no
 *                                                input name for: "open YouTube"; no `target` is ever
 *                                                reported, the player cannot read an app back)
 *   inputs     → `Alexa.InputController`        (the sources Amazon names; when the sources are
 *                                                the operator's own, only the `sequence` ones)
 *
 * `Speaker/AdjustVolume`, which Alexa sends for "volume up" when `Speaker` is present, is
 * handled as volume steps; `SetVolume` is refused (no absolute volume). A mute-only player with
 * a readback publishes `Speaker` alone, never a `StepSpeaker` advertising volume it cannot do.
 *
 * A property is reported only for a known value: an assumed `standby`, a null
 * mute and an unlisted volume or input produce no property at all (D393).
 */
import { DeviceFeature, MediaPlayerStatusSchema, type MediaPlayerStatus } from '@dominevo/types'
import type { AlexaCapability } from '../types.js'
import { iface } from './shared.js'
import type { AdapterDevice, GenericProperty } from './types.js'

export const CAP_MEDIA_PLAYER = 'media-player'

/** The input names Amazon accepts for `Alexa.InputController` (alexa-inputcontroller). */
const AMAZON_INPUTS: readonly string[] = [
  ...Array.from({ length: 7 }, (_, i) => `AUX ${i + 1}`),
  'BLURAY',
  'CABLE',
  'CD',
  'COAX 1',
  'COAX 2',
  'COMPOSITE 1',
  'DVD',
  'GAME',
  'HD RADIO',
  ...Array.from({ length: 10 }, (_, i) => `HDMI ${i + 1}`),
  'HDMI ARC',
  ...Array.from({ length: 10 }, (_, i) => `INPUT ${i + 1}`),
  'IPOD',
  ...Array.from({ length: 7 }, (_, i) => `LINE ${i + 1}`),
  'MEDIA PLAYER',
  'OPTICAL 1',
  'OPTICAL 2',
  'PHONO',
  'PLAYSTATION',
  'PLAYSTATION 3',
  'PLAYSTATION 4',
  'SATELLITE',
  'SMARTCAST',
  'TUNER',
  'TV',
  'USB',
  'USB DAC',
  'VIDEO 1',
  'VIDEO 2',
  'VIDEO 3',
  'XBOX',
]

function squash(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** The Amazon input a source name stands for ("hdmi1" → "HDMI 1"), or null. */
export function amazonInputOf(source: string): string | null {
  const wanted = squash(source)
  return AMAZON_INPUTS.find((name) => squash(name) === wanted) ?? null
}

/** A source the operator declared on a remote (planning#460). */
export type DeclaredSource = NonNullable<MediaPlayerStatus['declaredSources']>[number]

/**
 * The sources that are INPUTS. A player with its own sources offers them all; a
 * remote's declared sources split by kind (a `digits` source is a channel; a
 * `sequence` and an `ir` source are inputs).
 */
function inputSources(status: MediaPlayerStatus): readonly string[] {
  const declared = status.declaredSources
  if (declared === undefined) return status.availableSources
  return declared.filter((s) => s.kind !== 'digits').map((s) => s.name)
}

/** The inputs of a slice that Amazon has a name for, paired with the player's own name. */
export function inputPairs(
  status: MediaPlayerStatus,
): ReadonlyArray<{ readonly amazon: string; readonly source: string }> {
  const seen = new Set<string>()
  const pairs: Array<{ amazon: string; source: string }> = []
  for (const source of inputSources(status)) {
    const amazon = amazonInputOf(source)
    if (amazon === null || seen.has(amazon)) continue
    seen.add(amazon)
    pairs.push({ amazon, source })
  }
  return pairs
}

/** The declared inputs Amazon has no fixed name for: they cannot be offered, and are logged. */
export function unmappedInputs(status: MediaPlayerStatus): readonly string[] {
  if (status.declaredSources === undefined) return []
  return inputSources(status).filter((source) => amazonInputOf(source) === null)
}

/** The declared `sequence` sources Amazon has no input name for: apps `Alexa.Launcher` opens. */
export function launcherSources(status: MediaPlayerStatus | null): readonly DeclaredSource[] {
  return (status?.declaredSources ?? []).filter(
    (s) => s.kind === 'sequence' && amazonInputOf(s.name) === null,
  )
}

/**
 * Catalog identifiers Amazon documents (alexa-launcher: Prime Video's
 * `amzn1.alexa-ask-target.app.72095`); the rest of the catalog arrives by name.
 */
const LAUNCH_TARGET_NAMES: ReadonlyMap<string, string> = new Map([
  ['amzn1.alexa-ask-target.app.72095', 'Prime Video'],
])

/** The declared app a `LaunchTarget` names (by name, else by a known identifier), or null. */
export function launchTargetOf(
  status: MediaPlayerStatus | null,
  ask: { readonly name?: string | undefined; readonly identifier?: string | undefined },
): DeclaredSource | null {
  const apps = launcherSources(status)
  const byName = (name: string | undefined): DeclaredSource | null => {
    const wanted = squash(name ?? '')
    if (wanted.length === 0) return null
    return apps.find((a) => squash(a.name) === wanted) ?? null
  }
  return byName(ask.name) ?? byName(LAUNCH_TARGET_NAMES.get(ask.identifier ?? ''))
}

/** The declared channels (`digits` sources) of a slice. */
export function channelSources(status: MediaPlayerStatus | null): readonly DeclaredSource[] {
  return (status?.declaredSources ?? []).filter((s) => s.kind === 'digits' && s.number)
}

/** The declared channel an Alexa channel number or name points at, or null. */
export function channelOf(
  status: MediaPlayerStatus | null,
  ask: {
    readonly number?: string | undefined
    readonly name?: string | undefined
  },
): DeclaredSource | null {
  const channels = channelSources(status)
  const number = ask.number?.trim() ?? ''
  const name = ask.name?.trim().toLowerCase() ?? ''
  return (
    channels.find((c) => number.length > 0 && c.number === number) ??
    channels.find((c) => name.length > 0 && c.name.trim().toLowerCase() === name) ??
    null
  )
}

export function readMediaPlayerSlice(slice: unknown): MediaPlayerStatus | null {
  const parsed = MediaPlayerStatusSchema.safeParse(slice)
  return parsed.success ? parsed.data : null
}

const PLAYBACK_BY_FEATURE: ReadonlyArray<readonly [DeviceFeature, string]> = [
  [DeviceFeature.MediaPlayerStop, 'Stop'],
  [DeviceFeature.MediaPlayerNext, 'Next'],
  [DeviceFeature.MediaPlayerPrevious, 'Previous'],
]

export function playbackOperations(
  device: AdapterDevice,
  status: MediaPlayerStatus | null,
): readonly string[] {
  const reported = status !== null && status.stateSource === 'reported'
  return [
    ...(reported ? ['Play', 'Pause'] : []),
    ...PLAYBACK_BY_FEATURE.filter(([feature]) => device.features.includes(feature)).map(
      ([, operation]) => operation,
    ),
  ]
}

export function describeMediaPlayerCapabilities(device: AdapterDevice): readonly AlexaCapability[] {
  const has = (feature: DeviceFeature): boolean => device.features.includes(feature)
  const status = readMediaPlayerSlice(device.slices[CAP_MEDIA_PLAYER])
  const capabilities: AlexaCapability[] = []
  if (has(DeviceFeature.MediaPlayerPower))
    capabilities.push(iface('Alexa.PowerController', 'powerState'))
  const muteReadback = has(DeviceFeature.MediaPlayerMute) && status?.muteReadback === true
  const muteWithoutReadback = has(DeviceFeature.MediaPlayerMute) && !muteReadback
  if (has(DeviceFeature.MediaPlayerVolumeStep) || muteWithoutReadback) {
    capabilities.push({
      type: 'AlexaInterface',
      interface: 'Alexa.StepSpeaker',
      version: '3',
    })
  }
  if (muteReadback) capabilities.push(iface('Alexa.Speaker', 'muted'))
  if (has(DeviceFeature.MediaPlayerChannelStep) || channelSources(status).length > 0) {
    capabilities.push({
      type: 'AlexaInterface',
      interface: 'Alexa.ChannelController',
      version: '3',
    })
  }
  const operations = playbackOperations(device, status)
  if (operations.length > 0) {
    capabilities.push({
      type: 'AlexaInterface',
      interface: 'Alexa.PlaybackController',
      version: '3',
      supportedOperations: operations,
    })
  }
  const inputs = status === null ? [] : inputPairs(status)
  if (has(DeviceFeature.MediaPlayerSelectSource) && inputs.length > 0) {
    capabilities.push({
      ...iface('Alexa.InputController', 'input'),
      inputs: inputs.map((i) => ({ name: i.amazon })),
    })
  }
  if (has(DeviceFeature.MediaPlayerSelectSource) && launcherSources(status).length > 0) {
    capabilities.push(iface('Alexa.Launcher', 'target'))
  }
  return capabilities
}

/** The Alexa properties of a slice: only what is known. */
export function mediaPlayerProperties(slice: unknown): readonly GenericProperty[] {
  const status = readMediaPlayerSlice(slice)
  if (status === null) return []
  const out: GenericProperty[] = []
  if (status.state === 'off') {
    out.push({
      namespace: 'Alexa.PowerController',
      name: 'powerState',
      value: 'OFF',
    })
  } else if (status.state !== 'standby') {
    out.push({
      namespace: 'Alexa.PowerController',
      name: 'powerState',
      value: 'ON',
    })
  }
  if (status.isMuted !== null && status.muteReadback === true) {
    out.push({
      namespace: 'Alexa.Speaker',
      name: 'muted',
      value: status.isMuted,
    })
  }
  const input = inputPairs(status).find((i) => i.source === status.source)
  if (input !== undefined) {
    out.push({
      namespace: 'Alexa.InputController',
      name: 'input',
      value: input.amazon,
    })
  }
  return out
}
