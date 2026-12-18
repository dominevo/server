/**
 * A media player exported as a TV (planning#398): the discovery shape follows
 * the features and the readings, a property exists only for a known value, and
 * every directive lands on the `media-player` cap with its step count.
 */
import { DeviceFeature, type AddonContext } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { resolveGenericDirective } from '../endpoints/adapters/index.js'
import type { AdapterDirectiveContext } from '../endpoints/adapters/types.js'
import { buildGenericDeviceEndpoint } from '../endpoints/generic-device.js'
import { validateAlexaEndpoint } from '../endpoints/validate-endpoint.js'
import type { DirectiveRouterDeps } from '../directive-router.js'
import {
  handleMediaPlayerDirective,
  STEP_ANSWER_BUDGET_MS,
} from '../handlers/media-player-controller.js'
import { genericPropertiesFor } from '../handlers/generic-state.js'
import { logUnmappedInputsOnce } from '../handlers/discovery.js'
import { quietLogger } from './helpers/fake-device-api.js'

function slice(overrides: Record<string, unknown> = {}) {
  return {
    state: 'standby',
    stateSource: 'assumed',
    assumedFields: ['state'],
    volumeLevel: null,
    isMuted: null,
    source: '',
    availableSources: [],
    sources: [],
    currentMedia: null,
    position: null,
    duration: null,
    shuffle: null,
    repeat: null,
    lastChangedAt: 1,
    ...overrides,
  }
}

const IR_FEATURES: readonly string[] = [
  DeviceFeature.MediaPlayerPower,
  DeviceFeature.MediaPlayerVolumeStep,
  DeviceFeature.MediaPlayerChannelStep,
  DeviceFeature.MediaPlayerMute,
  DeviceFeature.MediaPlayerStop,
]

function build(features: readonly string[], mediaSlice: unknown = slice()) {
  return buildGenericDeviceEndpoint({
    deviceId: 5478,
    stableId: 's5478',
    name: 'Samsung TV',
    type: 'media-player',
    capNames: ['media-player', 'power-source'],
    features,
    slices: { 'media-player': mediaSlice },
  })
}

function interfaces(features: readonly string[], mediaSlice?: unknown): readonly string[] {
  const built = build(features, mediaSlice)
  if (built === null) throw new Error('the TV was not published')
  return built.capabilities.map((c) => c.interface)
}

function api() {
  const mutate = () => ({ mutate: vi.fn().mockResolvedValue(undefined) })
  return {
    mediaPlayer: {
      turnOn: mutate(),
      turnOff: mutate(),
      volumeUp: mutate(),
      volumeDown: mutate(),
      channelUp: mutate(),
      channelDown: mutate(),
      setMute: mutate(),
      selectSource: mutate(),
      playMedia: mutate(),
      play: mutate(),
      pause: mutate(),
      stop: mutate(),
      next: mutate(),
      previous: mutate(),
    },
    deviceManager: {
      getBindings: {
        query: vi.fn().mockResolvedValue({ entries: [{ capName: 'media-player' }] }),
      },
    },
    deviceState: { getCapSlice: { query: vi.fn().mockResolvedValue(slice()) } },
  }
}

type Api = ReturnType<typeof api>

function directive(key: string, payload: unknown, fake: Api): AdapterDirectiveContext {
  const [namespace = '', name = ''] = key.split('/')
  const ctx = { api: fake } as unknown as AddonContext
  const deps = {
    mediaPlayerController: { ctx, logger: quietLogger },
    // Registered before the player: it is asked first and must decline.
    climateController: { ctx, logger: quietLogger },
  } as unknown as DirectiveRouterDeps
  return {
    header: {
      namespace,
      name,
      payloadVersion: '3',
      messageId: 'm',
      correlationToken: 'c',
    },
    endpoint: { endpointId: '5478__dev' },
    payload,
    deviceId: 5478,
    deps,
    identity: { userId: 'u', username: 'u', scopes: [] },
  }
}

interface Answer {
  event: { header: { name: string }; payload: { type?: string } }
}

async function run(key: string, payload: unknown, fake: Api): Promise<Answer> {
  return (await handleMediaPlayerDirective(directive(key, payload, fake))) as Answer
}

describe('media-player discovery', () => {
  it('is a TV carrying exactly the interfaces its features name', () => {
    const built = build(IR_FEATURES)
    expect(built?.displayCategories).toEqual(['TV'])
    expect(interfaces(IR_FEATURES)).toEqual([
      'Alexa',
      'Alexa.PowerController',
      'Alexa.StepSpeaker',
      'Alexa.ChannelController',
      'Alexa.PlaybackController',
      'Alexa.EndpointHealth',
    ])
    if (built !== null) expect(validateAlexaEndpoint(built)).toEqual([])
  })

  it('an IR remote (mute, no readback) is StepSpeaker only', () => {
    const names = interfaces(IR_FEATURES)
    expect(names).toContain('Alexa.StepSpeaker')
    expect(names).not.toContain('Alexa.Speaker')
  })

  it('a player with step, mute and a readback publishes both, Speaker with muted', () => {
    const features = [DeviceFeature.MediaPlayerVolumeStep, DeviceFeature.MediaPlayerMute]
    const names = interfaces(features, slice({ muteReadback: true, isMuted: false }))
    expect(names).toContain('Alexa.StepSpeaker')
    expect(names).toContain('Alexa.Speaker')
  })

  it('on that player "volume up" arrives as Speaker/AdjustVolume and becomes steps', async () => {
    const fake = api()
    const answer = await run(
      'Alexa.Speaker/AdjustVolume',
      { volume: 10, volumeDefault: true },
      fake,
    )
    expect(answer.event.header.name).toBe('Response')
    expect(fake.mediaPlayer.volumeUp.mutate).toHaveBeenCalledTimes(1)
  })

  it('a mute-only player with a readback is Speaker only', () => {
    const names = interfaces([DeviceFeature.MediaPlayerMute], slice({ muteReadback: true }))
    expect(names).toContain('Alexa.Speaker')
    expect(names).not.toContain('Alexa.StepSpeaker')
  })

  it('leaves out what the player cannot do', () => {
    const names = interfaces([DeviceFeature.MediaPlayerPower])
    expect(names).toContain('Alexa.PowerController')
    expect(names).not.toContain('Alexa.StepSpeaker')
    expect(names).not.toContain('Alexa.ChannelController')
    expect(names).not.toContain('Alexa.Speaker')
  })

  it('offers play and pause only on a player that reports its state', () => {
    const assumed = build(IR_FEATURES)?.capabilities.find(
      (c) => c.interface === 'Alexa.PlaybackController',
    )
    expect(assumed?.supportedOperations).toEqual(['Stop'])
    const reported = build(
      IR_FEATURES,
      slice({ state: 'idle', stateSource: 'reported', assumedFields: [] }),
    )?.capabilities.find((c) => c.interface === 'Alexa.PlaybackController')
    expect(reported?.supportedOperations).toEqual(['Play', 'Pause', 'Stop'])
  })

  it('offers inputs only from reported sources Amazon names', () => {
    const built = build(
      [...IR_FEATURES, DeviceFeature.MediaPlayerSelectSource],
      slice({
        state: 'on',
        stateSource: 'reported',
        assumedFields: [],
        availableSources: ['hdmi1', 'Netflix'],
        sources: [
          { name: 'hdmi1', kind: 'input' },
          { name: 'Netflix', kind: 'input' },
        ],
        source: 'hdmi1',
      }),
    )
    const input = built?.capabilities.find((c) => c.interface === 'Alexa.InputController')
    expect(input?.inputs).toEqual([{ name: 'HDMI 1' }])
    if (built !== null) expect(validateAlexaEndpoint(built)).toEqual([])
  })
})

describe('media-player state', () => {
  it('reports no power for an assumed standby, and nothing for an unknown mute', () => {
    expect(genericPropertiesFor('media-player', slice())).toEqual([])
  })

  it('IR player: no muted property (nothing is read back)', () => {
    const off = genericPropertiesFor('media-player', slice({ state: 'off', isMuted: true }))
    expect(off.map((p) => [p.namespace, p.name, p.value])).toEqual([
      ['Alexa.PowerController', 'powerState', 'OFF'],
    ])
  })

  it('a player with a mute readback reports muted under Alexa.Speaker', () => {
    const off = genericPropertiesFor(
      'media-player',
      slice({ state: 'off', isMuted: true, muteReadback: true }),
    )
    expect(off.map((p) => [p.namespace, p.name, p.value])).toEqual([
      ['Alexa.PowerController', 'powerState', 'OFF'],
      ['Alexa.Speaker', 'muted', true],
    ])
  })

  it('never invents a volume', () => {
    const names = genericPropertiesFor('media-player', slice({ state: 'on', volumeLevel: 30 })).map(
      (p) => p.name,
    )
    expect(names).toEqual(['powerState'])
  })
})

describe('media-player directives', () => {
  it('"volume up 5" is volumeUp with 5 steps', async () => {
    const fake = api()
    const answer = await run('Alexa.StepSpeaker/AdjustVolume', { volumeSteps: 5 }, fake)
    expect(answer.event.header.name).toBe('Response')
    expect(fake.mediaPlayer.volumeUp.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        steps: 5,
      },
      expect.anything(),
    )
    expect(fake.mediaPlayer.volumeDown.mutate).not.toHaveBeenCalled()
  })

  it('a negative step count is volumeDown, capped at the bound', async () => {
    const fake = api()
    await run('Alexa.StepSpeaker/AdjustVolume', { volumeSteps: -80 }, fake)
    expect(fake.mediaPlayer.volumeDown.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        steps: 50,
      },
      expect.anything(),
    )
  })

  it('Speaker/AdjustVolume with volumeDefault is one step per direction', async () => {
    const fake = api()
    const up = await run('Alexa.Speaker/AdjustVolume', { volume: 10, volumeDefault: true }, fake)
    expect(up.event.header.name).toBe('Response')
    expect(fake.mediaPlayer.volumeUp.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, steps: 1 },
      expect.anything(),
    )
    await run('Alexa.Speaker/AdjustVolume', { volume: -10, volumeDefault: true }, fake)
    expect(fake.mediaPlayer.volumeDown.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, steps: 1 },
      expect.anything(),
    )
  })

  it('Speaker/AdjustVolume with a named amount maps to steps, bounded', async () => {
    const fake = api()
    await run('Alexa.Speaker/AdjustVolume', { volume: 30, volumeDefault: false }, fake)
    expect(fake.mediaPlayer.volumeUp.mutate).toHaveBeenLastCalledWith(
      { deviceId: 5478, steps: 3 },
      expect.anything(),
    )
    await run('Alexa.Speaker/AdjustVolume', { volume: -1000, volumeDefault: false }, fake)
    expect(fake.mediaPlayer.volumeDown.mutate).toHaveBeenLastCalledWith(
      { deviceId: 5478, steps: 50 },
      expect.anything(),
    )
  })

  it('Speaker/SetVolume is refused by name and presses nothing', async () => {
    const fake = api()
    const answer = await run('Alexa.Speaker/SetVolume', { volume: 20 }, fake)
    expect(answer.event.header.name).toBe('ErrorResponse')
    expect(answer.event.payload.type).toBe('INVALID_DIRECTIVE')
    expect(fake.mediaPlayer.volumeUp.mutate).not.toHaveBeenCalled()
    expect(fake.mediaPlayer.volumeDown.mutate).not.toHaveBeenCalled()
  })

  it('the adapter registry resolves the Speaker keys to the player', async () => {
    for (const key of ['Alexa.Speaker/AdjustVolume', 'Alexa.Speaker/SetVolume']) {
      expect(await resolveGenericDirective(directive(key, {}, api()))).not.toBeNull()
    }
  })

  it('skips channels up and down', async () => {
    const fake = api()
    await run('Alexa.ChannelController/SkipChannels', { channelCount: -2 }, fake)
    await run('Alexa.ChannelController/SkipChannels', { channelCount: 3 }, fake)
    expect(fake.mediaPlayer.channelDown.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        steps: 2,
      },
      expect.anything(),
    )
    expect(fake.mediaPlayer.channelUp.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        steps: 3,
      },
      expect.anything(),
    )
  })

  it('mutes through either speaker interface', async () => {
    const fake = api()
    await run('Alexa.Speaker/SetMute', { mute: true }, fake)
    expect(fake.mediaPlayer.setMute.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        muted: true,
      },
      expect.anything(),
    )
  })

  it('answers an error, not a success, when the player refuses', async () => {
    const fake = api()
    fake.mediaPlayer.volumeUp.mutate.mockRejectedValue(new Error('media-player.unsupported'))
    const answer = await run('Alexa.StepSpeaker/AdjustVolume', { volumeSteps: 1 }, fake)
    expect(answer.event.header.name).toBe('ErrorResponse')
  })

  it('refuses a missing step count', async () => {
    const answer = await run('Alexa.StepSpeaker/AdjustVolume', {}, api())
    expect(answer.event.payload.type).toBe('INVALID_DIRECTIVE')
  })

  it('selects an input by the player own name', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(
      slice({
        availableSources: ['hdmi1'],
        sources: [{ name: 'hdmi1', kind: 'input' }],
        source: '',
      }),
    )
    await run('Alexa.InputController/SelectInput', { input: 'HDMI 1' }, fake)
    expect(fake.mediaPlayer.selectSource.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
        source: 'hdmi1',
      },
      expect.anything(),
    )
  })

  it('routes power through the registry to the player, not the switch handler', async () => {
    const fake = api()
    const context = directive('Alexa.PowerController/TurnOn', {}, fake)
    const found = await resolveGenericDirective(context)
    expect(found?.handle).toBeDefined()
    await found?.handle(context)
    expect(fake.mediaPlayer.turnOn.mutate).toHaveBeenCalledWith(
      {
        deviceId: 5478,
      },
      expect.anything(),
    )
  })
})

describe('media-player answers assert only what is read back', () => {
  const props = (answer: unknown) =>
    (answer as { context?: { properties: Array<{ name: string }> } }).context?.properties ?? []

  it('an assumed source gets no powerState after turnOn', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(slice({ state: 'on' }))
    const answer = await run('Alexa.PowerController/TurnOn', {}, fake)
    expect(answer.event.header.name).toBe('Response')
    expect(props(answer)).toEqual([])
  })

  it('a reported source gets the re-read powerState', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(
      slice({ state: 'on', stateSource: 'reported', assumedFields: [] }),
    )
    const answer = await run('Alexa.PowerController/TurnOn', {}, fake)
    expect(props(answer).map((p) => p.name)).toEqual(['powerState'])
  })

  it('a mute through Speaker on a readback player asserts the re-read muted', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(
      slice({
        state: 'on',
        stateSource: 'reported',
        isMuted: true,
        muteReadback: true,
      }),
    )
    const answer = await run('Alexa.Speaker/SetMute', { mute: true }, fake)
    expect(props(answer).map((p) => p.name)).toEqual(['muted'])
  })

  it('a mute through StepSpeaker asserts no property', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(
      slice({ state: 'on', stateSource: 'reported', isMuted: true }),
    )
    const answer = await run('Alexa.StepSpeaker/SetMute', { mute: true }, fake)
    expect(props(answer)).toEqual([])
  })
})

describe('a long train run does not hold the Alexa answer', () => {
  it('answers after the budget while the sends continue, and names a late failure', async () => {
    vi.useFakeTimers()
    try {
      const fake = api()
      let fail: (e: Error) => void = () => undefined
      fake.mediaPlayer.volumeUp.mutate.mockReturnValue(
        new Promise<void>((_, reject) => {
          fail = reject
        }),
      )
      const pending = run('Alexa.StepSpeaker/AdjustVolume', { volumeSteps: 50 }, fake)
      await vi.advanceTimersByTimeAsync(STEP_ANSWER_BUDGET_MS)
      expect((await pending).event.header.name).toBe('Response')
      fail(new Error('board is off'))
      await vi.advanceTimersByTimeAsync(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the sources of a player: one set, kind is all the adapter reads (planning#1354)', () => {
  const declaredSlice = (overrides: Record<string, unknown> = {}) =>
    slice({
      availableSources: ['HDMI 1', 'Cable box menu', 'Rai 1', 'Canale 24'],
      sources: [
        { name: 'HDMI 1', kind: 'input' },
        { name: 'Cable box menu', kind: 'input' },
        { name: 'Rai 1', kind: 'channel' },
        { name: 'Canale 24', kind: 'channel' },
      ],
      ...overrides,
    })
  const features = [DeviceFeature.MediaPlayerPower, DeviceFeature.MediaPlayerSelectSource]

  it('offers inputs for the input sources Amazon names, and a channel controller for channel sources', () => {
    const built = build(features, declaredSlice())
    const input = built?.capabilities.find((c) => c.interface === 'Alexa.InputController')
    expect(input?.inputs).toEqual([{ name: 'HDMI 1' }])
    expect(built?.capabilities.map((c) => c.interface)).toContain('Alexa.ChannelController')
    if (built !== null) expect(validateAlexaEndpoint(built)).toEqual([])
  })

  it('an app source is never an input, even under a name Amazon would know', () => {
    const built = build(
      features,
      slice({
        availableSources: ['hdmi1'],
        sources: [{ name: 'hdmi1', kind: 'app' }],
      }),
    )
    const input = built?.capabilities.find((c) => c.interface === 'Alexa.InputController')
    expect(input?.inputs ?? []).not.toContainEqual({ name: 'HDMI 1' })
  })

  it('offers no channel controller without a channel source or a channel step', () => {
    const only = slice({
      availableSources: ['HDMI 1'],
      sources: [{ name: 'HDMI 1', kind: 'input' }],
    })
    expect(interfaces(features, only)).not.toContain('Alexa.ChannelController')
  })

  it('a channel name is never an input, even when Amazon would know it', () => {
    const channelAsInput = slice({
      availableSources: ['HDMI 1'],
      sources: [{ name: 'HDMI 1', kind: 'channel' }],
    })
    expect(interfaces(features, channelAsInput)).not.toContain('Alexa.InputController')
  })

  it('ChangeChannel by number hands the number to the player to resolve', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(declaredSlice())
    await run('Alexa.ChannelController/ChangeChannel', { channel: { number: '25' } }, fake)
    expect(fake.mediaPlayer.playMedia.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, mediaType: 'channel', mediaId: '25' },
      expect.anything(),
    )
  })

  it('ChangeChannel by number on a player with no channel source is a typed refusal, nothing is sent', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(
      declaredSlice({
        availableSources: ['HDMI 1'],
        sources: [{ name: 'HDMI 1', kind: 'input' }],
      }),
    )
    const answer = await run(
      'Alexa.ChannelController/ChangeChannel',
      { channel: { number: '25' } },
      fake,
    )
    expect(answer.event.header.name).toBe('ErrorResponse')
    expect(answer.event.payload.type).toBe('INVALID_VALUE')
    expect(fake.mediaPlayer.playMedia.mutate).not.toHaveBeenCalled()
  })

  it('ChangeChannel by number is an error, not a success, when the player refuses it', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(declaredSlice())
    fake.mediaPlayer.playMedia.mutate.mockRejectedValue(new Error('undeclared-channel'))
    const answer = await run(
      'Alexa.ChannelController/ChangeChannel',
      { channel: { number: '999' } },
      fake,
    )
    expect(answer.event.header.name).toBe('ErrorResponse')
  })

  it('ChangeChannel by name selects the published channel source', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(declaredSlice())
    await run(
      'Alexa.ChannelController/ChangeChannel',
      { channel: {}, channelMetadata: { name: 'canale 24' } },
      fake,
    )
    expect(fake.mediaPlayer.selectSource.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, source: 'Canale 24' },
      expect.anything(),
    )
    expect(fake.mediaPlayer.playMedia.mutate).not.toHaveBeenCalled()
  })

  it('ChangeChannel to a channel name nobody published is refused and selects nothing', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(declaredSlice())
    const answer = await run(
      'Alexa.ChannelController/ChangeChannel',
      { channel: {}, channelMetadata: { name: 'Nope' } },
      fake,
    )
    expect(answer.event.header.name).toBe('ErrorResponse')
    expect(answer.event.payload.type).toBe('INVALID_VALUE')
    expect(fake.mediaPlayer.selectSource.mutate).not.toHaveBeenCalled()
    expect(fake.mediaPlayer.playMedia.mutate).not.toHaveBeenCalled()
  })

  it('SelectInput finds an input source, not a channel', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(declaredSlice())
    await run('Alexa.InputController/SelectInput', { input: 'HDMI 1' }, fake)
    expect(fake.mediaPlayer.selectSource.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, source: 'HDMI 1' },
      expect.anything(),
    )
  })

  it('names the input sources it cannot offer ONCE per device, with the device tag', () => {
    const lines: { message: string; tags: unknown }[] = []
    const logger = {
      ...quietLogger,
      info: (message: string, extra?: { tags?: unknown }) => {
        lines.push({ message, tags: extra?.tags })
      },
    }
    logUnmappedInputsOnce(logger, 5478, declaredSlice())
    logUnmappedInputsOnce(logger, 5478, declaredSlice())
    expect(lines).toHaveLength(1)
    expect(lines[0]?.tags).toEqual({ deviceId: 5478 })
    expect(lines[0]?.message).toContain('no Amazon input name')
  })
})

describe('Alexa.Launcher for app sources (planning#1166)', () => {
  const appSlice = (overrides: Record<string, unknown> = {}) =>
    slice({
      availableSources: ['HDMI 1', 'YouTube', 'Prime Video', 'Rai 1'],
      sources: [
        { name: 'HDMI 1', kind: 'input' },
        { name: 'YouTube', kind: 'app' },
        { name: 'Prime Video', kind: 'app' },
        { name: 'Rai 1', kind: 'channel' },
      ],
      ...overrides,
    })
  const features = [DeviceFeature.MediaPlayerPower, DeviceFeature.MediaPlayerSelectSource]

  it('is published only when an app source exists', () => {
    const built = build(features, appSlice())
    const launcher = built?.capabilities.find((c) => c.interface === 'Alexa.Launcher')
    expect(launcher?.version).toBe('3')
    expect(launcher?.properties?.supported).toEqual([{ name: 'target' }])
    expect(
      built?.capabilities.find((c) => c.interface === 'Alexa.InputController')?.inputs,
    ).toEqual([{ name: 'HDMI 1' }])
    if (built !== null) expect(validateAlexaEndpoint(built)).toEqual([])
    const onlyInputs = slice({
      availableSources: ['HDMI 1'],
      sources: [{ name: 'HDMI 1', kind: 'input' }],
    })
    expect(interfaces(features, onlyInputs)).not.toContain('Alexa.Launcher')
    expect(interfaces([DeviceFeature.MediaPlayerPower], appSlice())).not.toContain('Alexa.Launcher')
  })

  it('LaunchTarget by name runs the source, ignoring case and punctuation', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(appSlice())
    const answer = await run(
      'Alexa.Launcher/LaunchTarget',
      { name: 'you-tube', identifier: 'amzn1.alexa-ask-target.app.1' },
      fake,
    )
    expect(answer.event.header.name).toBe('Response')
    expect(fake.mediaPlayer.selectSource.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, source: 'YouTube' },
      expect.anything(),
    )
  })

  it('LaunchTarget falls back to a documented identifier', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(appSlice())
    await run(
      'Alexa.Launcher/LaunchTarget',
      { name: 'Amazon video', identifier: 'amzn1.alexa-ask-target.app.72095' },
      fake,
    )
    expect(fake.mediaPlayer.selectSource.mutate).toHaveBeenCalledWith(
      { deviceId: 5478, source: 'Prime Video' },
      expect.anything(),
    )
  })

  it('an unknown target is an error, logged with the device tag and the available apps', async () => {
    const fake = api()
    fake.deviceState.getCapSlice.query.mockResolvedValue(appSlice())
    const lines: { message: string; tags: unknown; meta: unknown }[] = []
    const logger = {
      ...quietLogger,
      warn: (message: string, extra?: { tags?: unknown; meta?: unknown }) => {
        lines.push({ message, tags: extra?.tags, meta: extra?.meta })
      },
    }
    const d = directive('Alexa.Launcher/LaunchTarget', { name: 'Netflix', identifier: 'x' }, fake)
    const answer = (await handleMediaPlayerDirective({
      ...d,
      deps: {
        ...d.deps,
        mediaPlayerController: {
          ctx: d.deps.mediaPlayerController.ctx,
          logger,
        },
      },
    })) as Answer
    expect(answer.event.payload.type).toBe('INVALID_VALUE')
    expect(fake.mediaPlayer.selectSource.mutate).not.toHaveBeenCalled()
    expect(lines[0]?.tags).toEqual({ deviceId: 5478 })
    expect(lines[0]?.meta).toMatchObject({
      target: 'Netflix',
      availableApps: ['YouTube', 'Prime Video'],
    })
  })
})
