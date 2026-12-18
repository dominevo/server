/**
 * The directives of a media player exported as a TV (planning#398):
 * `Alexa.PowerController`, `Alexa.StepSpeaker`, `Alexa.Speaker`,
 * `Alexa.ChannelController`, `Alexa.PlaybackController`, `Alexa.InputController`,
 * each routed to the `media-player` cap. A step count goes through as `steps`
 * (the remote sends that many trains); a command the player cannot do comes back
 * as an ErrorResponse, never as a success.
 */
import type { AddonContext, IScopedLogger } from '@dominevo/types'
import { MEDIA_PLAYER_MAX_STEPS } from '@dominevo/types'
import { z } from 'zod'
import {
  CAP_MEDIA_PLAYER,
  channelByName,
  channelSources,
  inputPairs,
  launcherSources,
  launchTargetOf,
  mediaPlayerProperties,
  readMediaPlayerSlice,
} from '../endpoints/adapters/media-player-model.js'
import type { AdapterDirectiveContext, GenericProperty } from '../endpoints/adapters/types.js'
import { errorEnvelope } from './error-envelope.js'
import { alexaOrigin } from './on-behalf.js'

export interface MediaPlayerControllerContext {
  readonly ctx: AddonContext
  readonly logger: IScopedLogger
}

const UNCERTAINTY_MS = 1000
const CAP_SWITCH = 'switch'

const StepsPayload = z.object({ volumeSteps: z.number().int() })
const ChannelPayload = z.object({ channelCount: z.number().int() })
const ChangeChannelPayload = z.object({
  channel: z
    .object({
      number: z.string().optional(),
      callSign: z.string().optional(),
      affiliateCallSign: z.string().optional(),
    })
    .optional(),
  channelMetadata: z.object({ name: z.string().optional() }).optional(),
})
const SpeakerAdjustPayload = z.object({
  volume: z.number(),
  volumeDefault: z.boolean().optional(),
})
/** Alexa's own default for one "volume up": one step per direction. A named amount maps ~10 volume points per IR step. */
const VOLUME_POINTS_PER_STEP = 10
const MutePayload = z.object({ mute: z.boolean() })
const InputPayload = z.object({ input: z.string() })
const LaunchPayload = z.object({
  name: z.string().optional(),
  identifier: z.string().optional(),
})

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function success(c: AdapterDirectiveContext, properties: readonly GenericProperty[]): unknown {
  const now = new Date().toISOString()
  return {
    event: {
      header: {
        namespace: 'Alexa',
        name: 'Response',
        messageId: c.header.messageId,
        ...(c.header.correlationToken !== undefined
          ? { correlationToken: c.header.correlationToken }
          : {}),
        payloadVersion: '3',
      },
      endpoint: { endpointId: c.endpoint.endpointId },
      payload: {},
    },
    context: {
      properties: properties.map((p) => ({
        ...p,
        timeOfSample: now,
        uncertaintyInMilliseconds: UNCERTAINTY_MS,
      })),
    },
  }
}

/** PowerController on a media player, not on a switch: decided by the bound caps. */
export async function claimsMediaPlayerPower(c: AdapterDirectiveContext): Promise<boolean> {
  const deps = c.deps.mediaPlayerController
  try {
    const bindings = await deps.ctx.api.deviceManager.getBindings.query({
      deviceId: c.deviceId,
    })
    const caps = bindings.entries.map((e) => e.capName)
    return caps.includes(CAP_MEDIA_PLAYER) && !caps.includes(CAP_SWITCH)
  } catch (err: unknown) {
    deps.logger.warn('alexa media-player-controller: the bound caps could not be read', {
      tags: { deviceId: c.deviceId },
      meta: {
        error: message(err),
        decidedFrom: 'no previous answer: not claimed',
      },
    })
    return false
  }
}

/** How long a step command may run before Alexa is answered anyway (its own budget is ~8 s). */
export const STEP_ANSWER_BUDGET_MS = 3000

/** The properties a command may assert: only those the player READS back, never an assumption (D393). */
async function reportedProperties(
  c: AdapterDirectiveContext,
  namespace: string,
): Promise<readonly GenericProperty[]> {
  const deps = c.deps.mediaPlayerController
  try {
    const read = () =>
      deps.ctx.api.deviceState.getCapSlice.query({
        deviceId: c.deviceId,
        capName: CAP_MEDIA_PLAYER,
      })
    const slice = await (c.timer !== undefined ? c.timer.time('reportMs', read) : read())
    const status = readMediaPlayerSlice(slice)
    if (status === null || status.stateSource !== 'reported') return []
    return mediaPlayerProperties(slice).filter((p) => p.namespace === namespace)
  } catch (err: unknown) {
    deps.logger.warn('alexa media-player-controller: the state could not be re-read', {
      tags: { deviceId: c.deviceId },
      meta: { error: message(err) },
    })
    return []
  }
}

type Settled = { readonly ok: true } | { readonly ok: false; readonly error: unknown }

async function attempt(
  c: AdapterDirectiveContext,
  what: string,
  run: () => Promise<unknown>,
  options: { readonly namespace?: string; readonly slow?: boolean } = {},
): Promise<unknown> {
  const deps = c.deps.mediaPlayerController
  const settled: Promise<Settled> = (
    c.timer !== undefined ? c.timer.time('mutateMs', run) : run()
  ).then(
    (): Settled => ({ ok: true }),
    (error: unknown): Settled => ({ ok: false, error }),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const outcome =
    options.slow === true
      ? await Promise.race([
          settled,
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), STEP_ANSWER_BUDGET_MS)
          }),
        ])
      : await settled
  if (timer !== undefined) clearTimeout(timer)
  if (outcome === null) {
    // Many trains take longer than Alexa waits: answer now, and name a late failure.
    deps.logger.info(`alexa media-player-controller: ${what} still sending, answered`, {
      tags: { deviceId: c.deviceId },
    })
    void settled.then((late) => {
      if (!late.ok) {
        deps.logger.warn(`alexa media-player-controller: ${what} failed after the answer`, {
          tags: { deviceId: c.deviceId },
          meta: { error: message(late.error) },
        })
      }
    })
    return success(c, [])
  }
  if (!outcome.ok) {
    deps.logger.warn(`alexa media-player-controller: ${what} failed`, {
      tags: { deviceId: c.deviceId },
      meta: { error: message(outcome.error) },
    })
    return errorEnvelope(c.header, 'ENDPOINT_UNREACHABLE', `the player did not accept ${what}`)
  }
  deps.logger.info(`alexa media-player-controller: ${what}`, {
    tags: { deviceId: c.deviceId },
  })
  return success(
    c,
    options.namespace === undefined ? [] : await reportedProperties(c, options.namespace),
  )
}

async function volume(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = StepsPayload.safeParse(c.payload)
  if (!payload.success || payload.data.volumeSteps === 0) {
    return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'volumeSteps is required')
  }
  const steps = Math.min(Math.abs(payload.data.volumeSteps), MEDIA_PLAYER_MAX_STEPS)
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  const up = payload.data.volumeSteps > 0
  return attempt(
    c,
    `volume ${up ? 'up' : 'down'} ${steps}`,
    () =>
      up
        ? api.volumeUp.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity))
        : api.volumeDown.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity)),
    { slow: true },
  )
}

/**
 * `Alexa.Speaker/AdjustVolume` (sent for "volume up" whenever `Alexa.Speaker` is published): an IR player has no absolute volume, so the
 * amount maps to steps, and `SetVolume` is refused by name.
 */
async function speakerAdjust(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = SpeakerAdjustPayload.safeParse(c.payload)
  if (!payload.success || payload.data.volume === 0) {
    return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'volume is required')
  }
  const steps =
    payload.data.volumeDefault === true
      ? 1
      : Math.min(
          Math.max(Math.round(Math.abs(payload.data.volume) / VOLUME_POINTS_PER_STEP), 1),
          MEDIA_PLAYER_MAX_STEPS,
        )
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  const up = payload.data.volume > 0
  return attempt(
    c,
    `volume ${up ? 'up' : 'down'} ${steps}`,
    () =>
      up
        ? api.volumeUp.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity))
        : api.volumeDown.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity)),
    { slow: true },
  )
}

function speakerSetVolume(c: AdapterDirectiveContext): unknown {
  c.deps.mediaPlayerController.logger.warn(
    'alexa media-player-controller: SetVolume refused — the player reports no absolute volume',
    { tags: { deviceId: c.deviceId } },
  )
  return errorEnvelope(
    c.header,
    'INVALID_DIRECTIVE',
    'this player has no absolute volume, only volume steps',
  )
}

async function channel(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = ChannelPayload.safeParse(c.payload)
  if (!payload.success || payload.data.channelCount === 0) {
    return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'channelCount is required')
  }
  const steps = Math.min(Math.abs(payload.data.channelCount), MEDIA_PLAYER_MAX_STEPS)
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  const up = payload.data.channelCount > 0
  return attempt(
    c,
    `channel ${up ? 'up' : 'down'} ${steps}`,
    () =>
      up
        ? api.channelUp.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity))
        : api.channelDown.mutate({ deviceId: c.deviceId, steps }, alexaOrigin(c.identity)),
    { slow: true },
  )
}

/**
 * A player that publishes sources and none of them a `channel` cannot tune a
 * number: say so instead of sending it. A player that publishes no source at all
 * (or whose slice cannot be read) is left to resolve the number itself.
 */
async function declaresNoChannel(c: AdapterDirectiveContext): Promise<boolean> {
  try {
    const slice = await c.deps.mediaPlayerController.ctx.api.deviceState.getCapSlice.query({
      deviceId: c.deviceId,
      capName: CAP_MEDIA_PLAYER,
    })
    const status = readMediaPlayerSlice(slice)
    return status !== null && status.sources.length > 0 && channelSources(status).length === 0
  } catch (err: unknown) {
    c.deps.mediaPlayerController.logger.warn(
      'alexa media-player-controller: the channels could not be read, the player resolves the number',
      { tags: { deviceId: c.deviceId }, meta: { error: message(err) } },
    )
    return false
  }
}

/**
 * `ChangeChannel`: a channel by its number or its name. A number goes to the
 * player as it is: `playMedia` of a channel resolves it against the channels
 * the player declares and refuses one it does not. A name must be one of the
 * published `channel` sources and is then selected like any other source.
 */
async function changeChannel(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = ChangeChannelPayload.safeParse(c.payload)
  const deps = c.deps.mediaPlayerController
  const ask = payload.success
    ? {
        number: payload.data.channel?.number,
        name:
          payload.data.channelMetadata?.name ??
          payload.data.channel?.callSign ??
          payload.data.channel?.affiliateCallSign,
      }
    : null
  if (ask === null || (ask.number === undefined && ask.name === undefined)) {
    return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'a channel number or name is required')
  }
  const number = ask.number?.trim() ?? ''
  if (number.length > 0) {
    if (await declaresNoChannel(c)) {
      deps.logger.info(
        'alexa media-player-controller: change channel refused, no channel declared',
        {
          tags: { deviceId: c.deviceId },
          meta: { number },
        },
      )
      return errorEnvelope(c.header, 'INVALID_VALUE', 'the player declares no channels')
    }
    return attempt(
      c,
      `change channel ${number}`,
      () =>
        deps.ctx.api.mediaPlayer.playMedia.mutate(
          { deviceId: c.deviceId, mediaType: 'channel', mediaId: number },
          alexaOrigin(c.identity),
        ),
      { slow: true },
    )
  }
  let declared: ReturnType<typeof channelByName>
  try {
    const slice = await deps.ctx.api.deviceState.getCapSlice.query({
      deviceId: c.deviceId,
      capName: CAP_MEDIA_PLAYER,
    })
    declared = channelByName(readMediaPlayerSlice(slice), ask.name)
  } catch (err: unknown) {
    deps.logger.warn('alexa media-player-controller: the channels could not be read', {
      tags: { deviceId: c.deviceId },
      meta: { error: message(err) },
    })
    return errorEnvelope(c.header, 'ENDPOINT_UNREACHABLE', 'the player channels could not be read')
  }
  if (declared === null) {
    deps.logger.info('alexa media-player-controller: change channel refused, not declared', {
      tags: { deviceId: c.deviceId },
      meta: { name: ask.name ?? null },
    })
    return errorEnvelope(c.header, 'INVALID_VALUE', 'that channel is not declared on the player')
  }
  const chosen = declared.name
  return attempt(
    c,
    `change channel ${chosen}`,
    () =>
      deps.ctx.api.mediaPlayer.selectSource.mutate(
        { deviceId: c.deviceId, source: chosen },
        alexaOrigin(c.identity),
      ),
    { slow: true },
  )
}

async function mute(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = MutePayload.safeParse(c.payload)
  if (!payload.success) return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'mute is required')
  const muted = payload.data.mute
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  return attempt(
    c,
    `mute ${String(muted)}`,
    () => api.setMute.mutate({ deviceId: c.deviceId, muted }, alexaOrigin(c.identity)),
    { namespace: 'Alexa.Speaker' },
  )
}

async function power(c: AdapterDirectiveContext): Promise<unknown> {
  const on = c.header.name === 'TurnOn'
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  return attempt(
    c,
    on ? 'turn on' : 'turn off',
    () =>
      on
        ? api.turnOn.mutate({ deviceId: c.deviceId }, alexaOrigin(c.identity))
        : api.turnOff.mutate({ deviceId: c.deviceId }, alexaOrigin(c.identity)),
    { namespace: 'Alexa.PowerController' },
  )
}

async function playback(c: AdapterDirectiveContext): Promise<unknown> {
  const api = c.deps.mediaPlayerController.ctx.api.mediaPlayer
  const input = { deviceId: c.deviceId }
  switch (c.header.name) {
    case 'Play':
      return attempt(c, 'play', () => api.play.mutate(input, alexaOrigin(c.identity)))
    case 'Pause':
      return attempt(c, 'pause', () => api.pause.mutate(input, alexaOrigin(c.identity)))
    case 'Stop':
      return attempt(c, 'stop', () => api.stop.mutate(input, alexaOrigin(c.identity)))
    case 'Next':
      return attempt(c, 'next', () => api.next.mutate(input, alexaOrigin(c.identity)))
    case 'Previous':
      return attempt(c, 'previous', () => api.previous.mutate(input, alexaOrigin(c.identity)))
    default:
      return errorEnvelope(c.header, 'INVALID_DIRECTIVE', `unsupported ${c.header.name}`)
  }
}

async function selectInput(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = InputPayload.safeParse(c.payload)
  if (!payload.success) return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'input is required')
  const deps = c.deps.mediaPlayerController
  let source: string | undefined
  try {
    const slice = await deps.ctx.api.deviceState.getCapSlice.query({
      deviceId: c.deviceId,
      capName: CAP_MEDIA_PLAYER,
    })
    const status = readMediaPlayerSlice(slice)
    source =
      status === null
        ? undefined
        : inputPairs(status).find((i) => i.amazon === payload.data.input)?.source
  } catch (err: unknown) {
    deps.logger.warn('alexa media-player-controller: the sources could not be read', {
      tags: { deviceId: c.deviceId },
      meta: { error: message(err) },
    })
    return errorEnvelope(c.header, 'ENDPOINT_UNREACHABLE', 'the player sources could not be read')
  }
  if (source === undefined) {
    return errorEnvelope(c.header, 'INVALID_VALUE', `the player has no input ${payload.data.input}`)
  }
  const chosen = source
  return attempt(
    c,
    `select input ${chosen}`,
    () =>
      deps.ctx.api.mediaPlayer.selectSource.mutate(
        {
          deviceId: c.deviceId,
          source: chosen,
        },
        alexaOrigin(c.identity),
      ),
    { namespace: 'Alexa.InputController' },
  )
}

/** `Alexa.Launcher/LaunchTarget`: an `app` source the player publishes. */
async function launchTarget(c: AdapterDirectiveContext): Promise<unknown> {
  const payload = LaunchPayload.safeParse(c.payload)
  if (!payload.success) return errorEnvelope(c.header, 'INVALID_DIRECTIVE', 'target is required')
  const deps = c.deps.mediaPlayerController
  let source: string | undefined
  let available: readonly string[] = []
  try {
    const slice = await deps.ctx.api.deviceState.getCapSlice.query({
      deviceId: c.deviceId,
      capName: CAP_MEDIA_PLAYER,
    })
    const status = readMediaPlayerSlice(slice)
    available = launcherSources(status).map((s) => s.name)
    source = launchTargetOf(status, payload.data)?.name
  } catch (err: unknown) {
    deps.logger.warn('alexa media-player-controller: the sources could not be read', {
      tags: { deviceId: c.deviceId },
      meta: { error: message(err) },
    })
    return errorEnvelope(c.header, 'ENDPOINT_UNREACHABLE', 'the player sources could not be read')
  }
  if (source === undefined) {
    deps.logger.warn('alexa media-player-controller: launch target not declared, refused', {
      tags: { deviceId: c.deviceId },
      meta: {
        target: payload.data.name ?? null,
        identifier: payload.data.identifier ?? null,
        availableApps: available,
      },
    })
    return errorEnvelope(
      c.header,
      'INVALID_VALUE',
      `the player has no app ${payload.data.name ?? payload.data.identifier ?? ''}`,
    )
  }
  const chosen = source
  return attempt(
    c,
    `launch ${chosen}`,
    () =>
      deps.ctx.api.mediaPlayer.selectSource.mutate(
        { deviceId: c.deviceId, source: chosen },
        alexaOrigin(c.identity),
      ),
    { namespace: 'Alexa.Launcher' },
  )
}

/** The one handler behind every media-player directive. */
export async function handleMediaPlayerDirective(c: AdapterDirectiveContext): Promise<unknown> {
  switch (`${c.header.namespace}/${c.header.name}`) {
    case 'Alexa.PowerController/TurnOn':
    case 'Alexa.PowerController/TurnOff':
      return power(c)
    case 'Alexa.StepSpeaker/AdjustVolume':
      return volume(c)
    case 'Alexa.Speaker/AdjustVolume':
      return speakerAdjust(c)
    case 'Alexa.Speaker/SetVolume':
      return speakerSetVolume(c)
    case 'Alexa.StepSpeaker/SetMute':
    case 'Alexa.Speaker/SetMute':
      return mute(c)
    case 'Alexa.ChannelController/SkipChannels':
      return channel(c)
    case 'Alexa.ChannelController/ChangeChannel':
      return changeChannel(c)
    case 'Alexa.InputController/SelectInput':
      return selectInput(c)
    case 'Alexa.Launcher/LaunchTarget':
      return launchTarget(c)
    default:
      return c.header.namespace === 'Alexa.PlaybackController'
        ? playback(c)
        : errorEnvelope(c.header, 'INVALID_DIRECTIVE', `unsupported ${c.header.name}`)
  }
}
